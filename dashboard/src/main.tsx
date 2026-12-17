import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BarChart3, CalendarDays, CalendarRange, Clock3, LayoutDashboard, LogOut, Moon, Sun } from 'lucide-react';
import { ApiError, realtime, request, type Profile, type Session } from './api';
import { Logo,SignIn } from './auth';
import { Entries } from './entries';
import { Overview,PageHeader,type LiveState } from './overview';
import { Planner } from './planner';
import { Reports } from './reports';
import { Avatar,Failure,Skeleton,Toast } from './ui';
import './style.css';

type Tab='overview'|'entries'|'planner';
type Notice={kind:'ok'|'error';text:string};
const sessionKey='orderking-dashboard-session';
const config=[
  {id:'overview',label:'Overview',Icon:LayoutDashboard},
  {id:'entries',label:'Time entries',Icon:Clock3},
  {id:'planner',label:'Shifts & reports',Icon:CalendarDays},
] as const;
function getTab():Tab { const route=window.location.hash.replace(/^#/,'').split('/')[0];return route==='entries'||route==='planner'?route:'overview'; }
function loadSession():Session|null{
  try{
    const session=JSON.parse(sessionStorage.getItem(sessionKey)??'null') as Session|null;
    if(typeof session?.access_token==='string'&&typeof session.expires_at==='number'&&session.expires_at>Date.now()/1000)return session;
    sessionStorage.removeItem(sessionKey);
  }catch{/* session storage unavailable */}
  return null;
}
function App(){
  const [session,setSession]=useState<Session|null>(loadSession);
  const [profile,setProfile]=useState<Profile|null>(null);
  const [notice,setNotice]=useState<Notice|null>(null);
  const [authNotice,setAuthNotice]=useState('');
  const [authError,setAuthError]=useState('');
  const [authAttempt,setAuthAttempt]=useState(0);
  const [tab,setTab]=useState<Tab>(getTab);
  const [sub,setSub]=useState<'planner'|'reports'>(window.location.hash.endsWith('/reports')?'reports':'planner');
  const [theme,setTheme]=useState<'light'|'dark'>(()=>localStorage.getItem('orderking-theme')==='dark'?'dark':'light');
  const [revision,setRevision]=useState(0);
  const [live,setLive]=useState<LiveState>('polling');
  const closeToast=useCallback(()=>setNotice(null),[]);
  const logOut=useCallback((message='')=>{
    sessionStorage.removeItem(sessionKey);setSession(null);setProfile(null);setAuthNotice(message);setAuthError('');
  },[]);
  const expired=useCallback(()=>logOut('Your session expired. Sign in again to continue.'),[logOut]);
  function logIn(value:Session,user:Profile){
    sessionStorage.setItem(sessionKey,JSON.stringify(value));setProfile(user);setSession(value);setAuthNotice('');
    setNotice({kind:'ok',text:'Signed in successfully.'});
  }
  const navigate=(page:Tab,child:'planner'|'reports'='planner')=>{
    setTab(page);setSub(child);
    window.location.hash=page+(page==='planner'&&child==='reports'?'/reports':'');
  };
  useEffect(()=>{
    function sync(){setTab(getTab());setSub(window.location.hash.endsWith('/reports')?'reports':'planner');}
    window.addEventListener('hashchange',sync);
    return()=>window.removeEventListener('hashchange',sync);
  },[]);
  useEffect(()=>{document.documentElement.dataset.theme=theme;localStorage.setItem('orderking-theme',theme)},[theme]);
  useEffect(()=>{
    if(!session)return;
    const remaining=session.expires_at*1000-Date.now();
    if(remaining<=0){expired();return;}
    const handle=window.setTimeout(expired,Math.min(remaining,2_147_483_647));
    return()=>window.clearTimeout(handle);
  },[session,expired]);
  useEffect(()=>{
    if(!session||profile)return;
    const controller=new AbortController();
    request<Profile>('/auth/me',{session,signal:controller.signal}).then(result=>{
      if(controller.signal.aborted)return;
      if(result.role!=='admin'&&result.role!=='manager'){logOut('Managers and admins only.');return;}
      setProfile(result);setAuthError('');
    }).catch((err:unknown)=>{
      if(controller.signal.aborted)return;
      if(err instanceof ApiError&&(err.status===401||err.status===403)){expired();return;}
      setAuthError(err instanceof Error?err.message:'Could not restore the workspace session.');
    });
    return()=>controller.abort();
  },[session,profile,authAttempt,expired,logOut]);
  useEffect(()=>{
    if(!session||!profile||tab!=='overview')return;
    // Scoped to the overview: background activity must not interrupt a form.
    const clock=window.setInterval(()=>{if(!document.hidden)setRevision(x=>x+1)},60000);
    let channel:ReturnType<NonNullable<typeof realtime>['channel']>|null=null;
    let disposed=false;
    let debounce:number|undefined;
    const update=()=>{
      window.clearTimeout(debounce);
      debounce=window.setTimeout(()=>setRevision(x=>x+1),250);
    };
    if(realtime){
      setLive('connecting');
      void realtime.realtime.setAuth(session.access_token).then(()=>{
        if(disposed||!realtime)return;
        channel=realtime.channel(`admin-attendance-${profile.id}`)
          .on('postgres_changes',{event:'*',schema:'public',table:'time_entries'},update)
          .on('postgres_changes',{event:'*',schema:'public',table:'breaks'},update)
          .subscribe(status=>{if(!disposed)setLive(status==='SUBSCRIBED'?'live':status==='CHANNEL_ERROR'||status==='TIMED_OUT'||status==='CLOSED'?'polling':'connecting')});
      }).catch(()=>{if(!disposed)setLive('polling')});
    }else setLive('polling');
    return()=>{disposed=true;window.clearInterval(clock);window.clearTimeout(debounce);if(realtime&&channel)void realtime.removeChannel(channel)};
  },[session,profile,tab]);
  if(!session)return <SignIn onSignIn={logIn} notice={authNotice}/>;
  if(!profile)return <main className="restore-session"><Logo/>{authError?<Failure error={authError} onRetry={()=>{setAuthError('');setAuthAttempt(x=>x+1)}}/>:<Skeleton rows={3}/>}<button className="btn btn-neutral" onClick={()=>logOut()}>Return to sign in</button></main>;

  const workspace={
    session,revision,expired,
    changed:(message:string)=>{setRevision(x=>x+1);setNotice({kind:'ok',text:message})},
    failed:(message:string)=>setNotice({kind:'error',text:message}),
  };
  return <div className="workspace">
    <a href="#main-content" className="skip-link" onClick={event=>{event.preventDefault();document.getElementById("main-content")?.focus()}}>Skip to content</a>
    <aside className="sidebar"><div className="side-top"><Logo/></div>
      <div className="nav-label">WORKSPACE</div>
      <nav className="nav-links" aria-label="Main navigation">{config.map(({id,label,Icon})=><button key={id} className={'nav-link '+(id===tab?'nav-selected':'')} aria-label={label} aria-current={id===tab?'page':undefined} onClick={()=>navigate(id)}><Icon size={19}/><span>{label}</span></button>)}</nav>
      <div className="side-footer"><div className="sidebar-meta"><span className="live-dot"/><div><strong>OrderKing Egypt</strong><small>Cairo workspace</small></div></div><button className="nav-link sign-out" aria-label="Sign out" onClick={()=>logOut()}><LogOut size={18}/><span>Sign out</span></button></div>
    </aside>
    <div className="workspace-body"><div className="topbar"><div className="topbar-label"><span>WORKSPACE</span><b>/</b><strong>{config.find(x=>x.id===tab)?.label}</strong></div><div className="topbar-actions"><button className="icon-btn theme-btn" onClick={()=>setTheme(t=>t==='dark'?'light':'dark')} title={theme==='dark'?'Switch to light mode':'Switch to dark mode'} aria-label={theme==='dark'?'Switch to light mode':'Switch to dark mode'}>{theme==='dark'?<Sun size={19}/>:<Moon size={19}/>}</button><div className="topbar-person"><Avatar name={profile.name} url={profile.avatar_url}/><div><strong>{profile.name}</strong><small>{profile.role}</small></div></div></div></div>
      <main className="page" id="main-content" tabIndex={-1}>
        {tab==='overview'&&<Overview {...workspace} live={live} goEntries={()=>navigate('entries')} goReports={()=>navigate('planner','reports')}/>}
        {tab==='entries'&&<Entries {...workspace}/>}
        {tab==='planner'&&<>
          <PageHeader eyebrow="OPERATIONS · PLANNING" title="Shifts & reports" detail="Plan the coming week and compare attendance over time."/>
          <nav className="subnav" aria-label="Planning and reports"><button aria-current={sub==='planner'?'page':undefined} onClick={()=>navigate('planner')}><CalendarRange size={17}/>Shift planner</button><button aria-current={sub==='reports'?'page':undefined} onClick={()=>navigate('planner','reports')}><BarChart3 size={17}/>Reports</button></nav>
          {sub==='planner'?<Planner {...workspace}/>:<Reports {...workspace}/>}
        </>}
        <footer className="workspace-footer"><span>ORDERKING / TIME TRACKER</span><span>All times in Africa/Cairo</span></footer>
      </main>
    </div>
    <Toast notice={notice} onClose={closeToast}/>
  </div>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>);
