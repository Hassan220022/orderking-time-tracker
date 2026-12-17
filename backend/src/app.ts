import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { createClient, type SupabaseClient, type User, type Session } from '@supabase/supabase-js';
import { ZodError, type z } from 'zod';
import { type Config } from './config.js';
import { v } from './validation.js';
import { currentReportWeek, makeReport, reportAddDays, reportCsv, reportDayBoundary, reportWeekStart, type ReportEntry } from './reports.js';

type Role = 'employee'|'manager'|'admin';
type ProfileRow = {id:string;name:string;role:Role;weekly_target_hours:number;avatar_path:string|null};
type Identity = {uid:string;token:string;role:Role;profile:ProfileRow;db:SupabaseClient};
const fields = 'id,name,role,weekly_target_hours,avatar_path';
const min=(a:string,b:string)=>a<b?a:b;
const max=(a:string,b:string)=>a>b?a:b;
class HttpError extends Error {
  constructor(readonly statusCode:number,message:string) { super(message); }
}
type ProviderError = {code?:string;message:string;status?:number};
const requireResult = <T>(r:{data:T;error:ProviderError|null}):T => {
  if (!r.error) return r.data;
  const code=r.error.code ?? '';
  const match=/^PT(400|401|403|404|409)$/.exec(code);
  if (match) throw new HttpError(Number(match[1]),r.error.message);
  if (code==='23505'||code==='23503'||code==='23P01') throw new HttpError(409,'This change conflicts with an existing record.');
  if (code==='23514'||code==='22007'||code==='22008'||code==='22P02') throw new HttpError(400,'The supplied data is invalid.');
  if (code==='42501'||r.error.status===403) throw new HttpError(403,'You do not have access to this resource.');
  if (code==='PGRST301'||code==='PGRST303'||r.error.status===401) throw new HttpError(401,'Sign in again to continue.');
  throw new Error('Supabase request failed'+(code?` (${code})`:''));
};
const verifyAuthError = (e:ProviderError|null) => {
  if (!e) return;
  if(e.status===429) throw new HttpError(429,'Too many authentication requests. Try again shortly.');
  if (['email_not_confirmed','invalid_credentials'].includes(e.code??'')) throw new HttpError(401,'Email or password is incorrect, or the email is not confirmed.');
  if (['user_already_exists','email_exists'].includes(e.code??'')) throw new HttpError(409,'An account with that email already exists.');
  if (e.code==='weak_password'||e.status===422||e.status===400) throw new HttpError(400,'Check your email and password and try again.');
  throw new Error('Supabase Auth service returned an unexpected error.');
};
const publicProfile=(r:ProfileRow, avatarUrl:string|null = null) => ({
  id:r.id,name:r.name,role:r.role,weekly_target_hours:r.weekly_target_hours,avatar_url:avatarUrl,
});
const authResponse=(session:Session|null,user:User|null) => ({
  access_token:session?.access_token??null,refresh_token:session?.refresh_token??null,
  expires_at:session?.expires_at??(session?Math.floor(Date.now()/1000)+session.expires_in:null),
  user:user?{id:user.id,email:user.email??null}:null,
});
const parseBody = <S extends z.ZodType>(req:FastifyRequest,schema:S) => schema.parse(req.body??{});
const parseQuery = <S extends z.ZodType>(req:FastifyRequest,schema:S) => schema.parse(req.query??{});
const routeId=(r:FastifyRequest)=>v.id.parse(r.params).id;

export async function createApp(config:Config, transport:typeof fetch=fetch) {
  const app=Fastify({logger:{level:config.LOG_LEVEL,redact:['req.headers.authorization','req.headers.cookie']},bodyLimit:16*1024});
  const sessions={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,flowType:'implicit' as const};
  const makeClient=(token?:string) => createClient(config.SUPABASE_URL,config.SUPABASE_PUBLISHABLE_KEY,{
    global:{fetch:transport,headers:token?{Authorization:`Bearer ${token}`}:{}},auth:sessions,
  });
  const protect = async (req:FastifyRequest, supervisor=false):Promise<Identity> => {
    const token=/^Bearer ([A-Za-z0-9._~-]+)$/i.exec(req.headers.authorization??'')?.[1];
    if (!token||token.length>8192) throw new HttpError(401,'Sign in to continue.');
    const db=makeClient(token);
    const {data,error}=await db.auth.getUser(token);
    if (error||!data.user) {
      if (error?.status && error.status>=500) throw new Error('Supabase Auth is temporarily unavailable.');
      throw new HttpError(401,'Your session is no longer valid. Sign in again.');
    }
    const profile = requireResult(await db.from('profiles').select(fields).eq('id',data.user.id).maybeSingle()) as ProfileRow|null;
    if (!profile) throw new HttpError(403,'No Time Tracker profile is associated with this account.');
    const role=profile.role;
    if (supervisor && (!['admin','manager'].includes(role)||data.user.app_metadata.role!==role)){
      throw new HttpError(403,'Manager or administrator access is required.');
    }
    return {uid:data.user.id,token,role,profile,db};
  };
  const signedProfile = async (ctx:Identity) => {
    const path=ctx.profile.avatar_path;
    if (!path) return publicProfile(ctx.profile);
    const link=await ctx.db.storage.from('tracker-avatars').createSignedUrl(path,3600);
    return publicProfile(ctx.profile,link.data?.signedUrl??null);
  };
  const privateResponse = (reply:FastifyReply) => {reply.header('Cache-Control','no-store');};
  await app.register(cors,{
    origin:(origin,callback)=>callback(null,!origin||config.CORS_ORIGINS.includes(origin)),
    methods:['GET','POST','PATCH','OPTIONS'],allowedHeaders:['Content-Type','Authorization'],exposedHeaders:['Date','Content-Disposition'],
  });
  await app.register(rateLimit,{max:300,timeWindow:'1 minute'});
  app.addHook('onSend',async(_request,reply,payload)=>{privateResponse(reply);return payload;});
  app.setNotFoundHandler((_req,reply)=>reply.code(404).send({statusCode:404,error:'Not Found',message:'The requested route does not exist.'}));
  app.setErrorHandler((error,request,reply)=>{
    let code=500;
    let message='The request could not be completed.';
    if(error instanceof ZodError){
      code=400;
      message=error.issues.map(i=>`${i.path.join('.')||'request'}: ${i.message}`).join('; ').slice(0,450);
    } else if(error instanceof HttpError) {
      code=error.statusCode;message=error.message;
    } else if(typeof error==='object'&&error!==null&&'statusCode' in error&&typeof error.statusCode==='number'&&error.statusCode>=400&&error.statusCode<500) {
      code=error.statusCode;message=code===429?'Too many requests. Try again shortly.':code===413?'The request exceeds the upload limit.':'Check the request body and try again.';
    } else {
      request.log.error({msg:error instanceof Error?error.message:'Unexpected failure'},'Request failed');
    }
    return reply.code(code).send({statusCode:code,error:STATUS_CODES[code]??'Error',message});
  });

  app.get('/health',async(r)=>{parseQuery(r,v.empty);return {status:'ok'};});
  app.post('/auth/register',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async(req,reply)=>{
    const {email,password,name}=parseBody(req,v.register);
    const result=await makeClient().auth.signUp({email,password,options:{data:{name}}});
    verifyAuthError(result.error);
    return reply.code(201).send(authResponse(result.data.session,result.data.user));
  });
  app.post('/auth/login',{config:{rateLimit:{max:20,timeWindow:'1 minute'}}},async(req)=>{
    const body=parseBody(req,v.login);
    const result=await makeClient().auth.signInWithPassword(body);
    verifyAuthError(result.error);
    return authResponse(result.data.session,result.data.user);
  });
  app.post('/auth/forgot-password',{config:{rateLimit:{max:8,timeWindow:'1 minute'}}},async(req)=>{
    const {email}=parseBody(req,v.forgot);
    const result=await makeClient().auth.resetPasswordForEmail(email,{redirectTo:config.PASSWORD_RESET_REDIRECT});
    if(result.error) {
      if(result.error.status===429) throw new HttpError(429,'Too many recovery requests. Try again shortly.');
      if((result.error.status??500)>=500) throw new Error('Supabase recovery service returned an unexpected error.');
      req.log.warn({code:result.error.code,status:result.error.status},'Recovery request could not deliver; preserving generic response');
    }
    return {message:'If the account is eligible, you will receive a password reset email.'};
  });
  app.get('/auth/me',async(req)=>{
    parseQuery(req,v.empty);
    return signedProfile(await protect(req));
  });
  app.post('/auth/reset-password',{config:{rateLimit:{max:12,timeWindow:'1 minute'}}},async(req)=>{
    const {password}=parseBody(req,v.reset);
    const ctx=await protect(req);
    const update=await transport(`${config.SUPABASE_URL}/auth/v1/user`,{
      method:'PUT',headers:{apikey:config.SUPABASE_PUBLISHABLE_KEY,Authorization:`Bearer ${ctx.token}`,'Content-Type':'application/json'},
      body:JSON.stringify({password}),signal:AbortSignal.timeout(12000),
    });
    if (!update.ok) {
      if (update.status===401||update.status===403) throw new HttpError(update.status,'Your session cannot change the password. Request a new reset link.');
      if (update.status===429) throw new HttpError(429,'Too many requests. Try again shortly.');
      if (update.status===400||update.status===422) throw new HttpError(400,'Use a different password that meets the account policy.');
      throw new Error('Supabase password update failed.');
    }
    return {message:'Password updated.'};
  });
  app.patch('/auth/avatar',{bodyLimit:2_850_000,config:{rateLimit:{max:15,timeWindow:'1 minute'}}},async(req)=>{
    const ctx=await protect(req);
    const body=parseBody(req,v.avatar);
    const bytes=Buffer.from(body.data_base64,'base64');
    const type=body.content_type;
    const matches=type==='image/png'
      ? bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
      : type==='image/jpeg' ? bytes.subarray(0,3).equals(Buffer.from([255,216,255]))
      : bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
    if(!matches||bytes.length>2_097_152||bytes.length<12) throw new HttpError(400,'Upload a matching PNG, JPEG or WebP image under 2 MB.');
    const path=`${ctx.uid}/avatar.${type.split('/')[1]}`;
    requireResult(await ctx.db.storage.from('tracker-avatars').upload(path,bytes,{contentType:type,upsert:true}));
    requireResult(await ctx.db.rpc('tracker_set_avatar',{p_path:path}));
    // Keep at most one file per accepted extension; removing a previous path
    // here can race a concurrent upload of the old format and delete its image.
    return signedProfile({...ctx,profile:{...ctx.profile,avatar_path:path}});
  });

  app.get('/employees',async(req)=>{
    parseQuery(req,v.empty);
    const {db}=await protect(req,true);
    const people:ProfileRow[]=[];
    for(let first=0;;first+=500){
      const batch=requireResult(await db.from('profiles').select(fields).eq('role','employee').order('name').order('id').range(first,first+499)) as ProfileRow[];
      people.push(...batch);
      if(batch.length<500)break;
    }
    return {items:people.map(p=>publicProfile(p))};
  });
  app.get('/break-rules',async(req)=>{
    parseQuery(req,v.empty);
    const {db}=await protect(req);
    return {items:requireResult(await db.from('break_rules').select('id,min_work_minutes,required_break_minutes').order('min_work_minutes'))};
  });
  app.get('/shifts/my',async(req)=>{
    const q=parseQuery(req,v.myShifts);
    const {db,uid}=await protect(req);
    let query=db.from('shifts').select('*').eq('user_id',uid).neq('status','cancelled').order('planned_start').order('id');
    // Include an overnight shift that extends into the selected range.
    if(q.from) query=query.gt('planned_end',reportDayBoundary(q.from));
    if(q.to) query=query.lt('planned_start',reportDayBoundary(reportAddDays(q.to,1)));
    return {items:requireResult(await query)};
  });
  app.get('/shifts',async(req)=>{
    const q=parseQuery(req,v.shifts);
    const {db}=await protect(req,true);
    const monday=q.week?reportWeekStart(q.week):undefined;
    const from=q.from??monday,to=q.to??(monday?reportAddDays(monday,6):undefined);
    let query=db.from('shifts').select('*').order('planned_start').order('id');
    if(q.employee_id)query=query.eq('user_id',q.employee_id);
    if(from)query=query.gt('planned_end',reportDayBoundary(from));
    if(to)query=query.lt('planned_start',reportDayBoundary(reportAddDays(to,1)));
    return {items:requireResult(await query)};
  });
  app.post('/shifts',async(req,reply)=>{
    const p_data=parseBody(req,v.newShift);
    const {db}=await protect(req,true);
    const shift=requireResult(await db.rpc('tracker_write_shift',{p_id:null,p_data}));
    return reply.code(201).send(shift);
  });
  app.patch('/shifts/:id',async(req)=>{
    const p_id=routeId(req),p_data=parseBody(req,v.editShift);
    const {db}=await protect(req,true);
    return requireResult(await db.rpc('tracker_write_shift',{p_id,p_data}));
  });

  const clock = async (ctx:Identity,action:string,id?:string,data?:Record<string,unknown>) => {
    const entryId=requireResult(await ctx.db.rpc('tracker_clock',{p_action:action,...(id?{p_id:id}:{}),...(data?{p_data:data}:{})}));
    return {entry:requireResult(await ctx.db.from('tracker_entry_view').select('*').eq('id',entryId).single())};
  };
  app.post('/time-entries/clock-in',async(req)=>{
    parseBody(req,v.empty);
    return clock(await protect(req),'clock_in');
  });
  app.post('/time-entries/clock-out',async(req)=>{
    parseBody(req,v.empty);
    return clock(await protect(req),'clock_out');
  });
  app.post('/time-entries/:id/breaks',async(req)=>{
    parseBody(req,v.empty);
    const id=routeId(req);
    return clock(await protect(req),'break_start',id);
  });
  app.patch('/breaks/:id/end',async(req)=>{
    parseBody(req,v.empty);
    const id=routeId(req);
    return clock(await protect(req),'break_end',id);
  });
  app.get('/time-entries/current',async(req)=>{
    parseQuery(req,v.empty);
    const {db,uid}=await protect(req);
    return {entry:requireResult(await db.from('tracker_entry_view').select('*').eq('user_id',uid).is('clock_out',null).maybeSingle())};
  });
  const listEntries=async(req:FastifyRequest,all:boolean)=>{
    const q=parseQuery(req,v.entries);
    const {db,uid}=await protect(req,all);
    const employee=all?q.employee_id:uid;
    let query=db.from('tracker_entry_view').select('*',{count:'exact'}).order('clock_in',{ascending:false}).order('id');
    if(employee) query=query.eq('user_id',employee);
    if(q.status)query=query.eq('status',q.status);
    if(q.open!==undefined)query=q.open?query.is('clock_out',null):query.not('clock_out','is',null);
    if(q.from)query=query.gte('clock_in',reportDayBoundary(q.from));
    if(q.to)query=query.lt('clock_in',reportDayBoundary(reportAddDays(q.to,1)));
    const start=(q.page-1)*q.limit;
    const result=await query.range(start,start+q.limit-1);
    return {items:requireResult(result),page:q.page,limit:q.limit,total:result.count??0};
  };
  app.get('/time-entries/my',(req)=>listEntries(req,false));
  app.get('/time-entries',(req)=>listEntries(req,true));
  app.patch('/time-entries/:id',async(req)=>{
    const data=parseBody(req,v.correction),id=routeId(req);
    return clock(await protect(req,true),'correct',id,data);
  });
  app.patch('/time-entries/:id/approve',async(req)=>{
    parseBody(req,v.empty);
    const id=routeId(req);
    return clock(await protect(req,true),'approve',id);
  });

  const report=async(req:FastifyRequest)=>{
    const q=parseQuery(req,v.report);
    const {db,uid}=await protect(req,true);
    const now=new Date(),{today,monday,sunday}=currentReportWeek(now);
    const from=q.from??(q.to?reportAddDays(q.to,-27):reportAddDays(monday,-14));
    const to=q.to??(q.from?max(from,today):sunday);
    if (to<from||to>reportAddDays(from,366)) throw new HttpError(400,'Choose a reporting window no longer than 367 days.');
    const lower=reportDayBoundary(min(monday,from)),upper=reportDayBoundary(reportAddDays(max(sunday,to),1));
    let head=db.from('time_entries').select('id',{count:'exact',head:true}).is('clock_out',null);
    if(q.employee_id)head=head.eq('user_id',q.employee_id);
    const active=await head;
    requireResult(active);
    const rows:ReportEntry[]=[];
    for(let first=0;;first+=500){
      let query=db.from('tracker_entry_view').select('user_id,clock_in,clock_out,worked_minutes,overtime_minutes,late_minutes')
        .gte('clock_in',lower).lt('clock_in',upper).order('clock_in').order('id');
      if(q.employee_id)query=query.eq('user_id',q.employee_id);
      const page=requireResult(await query.range(first,first+499)) as ReportEntry[];
      rows.push(...page);
      if(page.length<500)break;
    }
    return {db,uid,result:makeReport(rows,active.count??0,q.group_by,from,to,q.employee_id,now),from,to};
  };
  app.get('/reports/summary',async(req)=>(await report(req)).result);
  app.get('/reports/export',async(req,reply)=>{
    const {db,uid,result,from,to}=await report(req);
    const data=reportCsv(result);
    const filename=`time-report-${from}-to-${to}.csv`;
    requireResult(await db.storage.from('tracker-exports').upload(`${uid}/${randomUUID()}-${filename}`,Buffer.from(data),{contentType:'text/csv'}));
    return reply.type('text/csv; charset=utf-8').header('Content-Disposition',`attachment; filename="${filename}"`).send(data);
  });

  return app;
}
