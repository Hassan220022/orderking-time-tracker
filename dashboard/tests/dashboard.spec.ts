import { expect,test,type Page } from '@playwright/test';
import { addDays,dayKey,startWeek } from '../src/time';
const today=dayKey(),week=startWeek(today);
const account={id:'staff-1',name:'Nour Admin',role:'admin',weekly_target_hours:40};
const entry={
  id:'e1',user_id:'worker-1',shift_id:'s1',clock_in:today+'T07:05:00Z',clock_out:today+'T16:20:00Z',status:'pending',corrected_by:null,correction_note:null,
  worked_minutes:510,overtime_minutes:30,late_minutes:5,break_warning:null,
  breaks:[{id:'b1',time_entry_id:'e1',start_at:today+'T11:00:00Z',end_at:today+'T11:45:00Z'}],
  employee:{id:'worker-1',name:'Salma Demo'},
};
const initialShifts=[{id:'s1',user_id:'worker-1',planned_start:today+'T07:00:00Z',planned_end:today+'T15:00:00Z',location:'Cairo HQ',status:'scheduled'}];
async function mock(page:Page, employeeOnly=false){
  let status='pending';
  const shifts=[...initialShifts];
  const calls:{method:string;path:string;body:unknown}[]=[];
  await page.route('http://localhost:4000/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method();
    const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization, content-type','access-control-allow-methods':'GET, POST, PATCH, OPTIONS'};
    if(method==='OPTIONS'){await route.fulfill({status:204,headers});return;}
    const body=req.postData()?req.postDataJSON():null;
    calls.push({method,path,body});
    if(path==='/reports/export'){await route.fulfill({headers,contentType:'text/csv',body:'period,hours\n'+today+',8.5\n'});return;}
    let json:unknown;
    if(path==='/auth/login')json={access_token:'test-token',expires_at:Math.floor(Date.now()/1000)+3600};
    if(path==='/auth/me')json={...account,role:employeeOnly?'employee':'admin'};
    if(path==='/employees')json={items:[{id:'worker-1',name:'Salma Demo'}]};
    if(path==='/time-entries')json={items:url.searchParams.has('open')?[{...entry,id:'e2',clock_out:null}]:url.searchParams.get('status')==='pending'&&status!=='pending'?[]:[{...entry,status}],total:url.searchParams.get('status')==='pending'&&status!=='pending'?0:1,page:1,limit:12};
    if(path==='/time-entries/e1'&&method==='PATCH'){status='corrected';json={entry:{...entry,status}};}
    if(path==='/time-entries/e1/approve'&&method==='PATCH'){status='approved';json={entry:{...entry,status}};}
    if(path==='/shifts'){
      if(method==='POST'){shifts.push({id:'s2',status:'scheduled',...body});}
      const monday=url.searchParams.get('week')??week;
      json={items:shifts.filter(s=>dayKey(s.planned_start)>=monday&&dayKey(s.planned_start)<=addDays(monday,6))};
    }
    if(path==='/shifts/s2'&&method==='PATCH'){const s=shifts.find(x=>x.id==='s2')!;Object.assign(s,body);json={shift:s};}
    if(path==='/reports/summary')json={items:[{period:today,hours:8.5,overtime_hours:0.5,late_arrivals:1}],kpis:{clocked_in_now:1,hours_this_week:8.5,overtime_hours:0.5,late_arrivals_today:1}};
    if(!json){await route.fulfill({status:404,headers,json:{message:'No fixture for '+path}});return;}
    await route.fulfill({headers,json});
  });
  return calls;
}
async function login(page:Page){
  await page.goto('/');
  await page.getByLabel('Work email').fill('nour@example.test');
  await page.getByLabel('Password',{exact:true}).fill('Test-password-123');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
}

test('refuses employee sessions',async({page})=>{
  await mock(page,true);await login(page);
  await expect(page.getByRole('alert')).toContainText('managers and admins only');
  await expect(page.getByRole('heading',{name:'Workforce overview'})).toHaveCount(0);
});

test('overview, correction and approval, filter, session restore, theme and sign-out',async({page})=>{
  const calls=await mock(page);await login(page);
  await expect(page.getByRole('heading',{name:'Workforce overview'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'On the clock'})).toBeVisible();
  await expect(page.getByText('Salma Demo')).toBeVisible();
  await page.getByRole('button',{name:'Time entries',exact:true}).click();
  await page.getByRole('button',{name:'Correct entry for Salma Demo'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Correction note').fill('Verified with the shift lead.');
  await dialog.getByRole('button',{name:'Save correction'}).click();
  await expect(page.getByText('Correction saved.')).toBeVisible();
  expect(calls.find(c=>c.method==='PATCH'&&c.path==='/time-entries/e1')?.body).toMatchObject({correction_note:'Verified with the shift lead.'});
  await page.getByRole('button',{name:'Approve entry for Salma Demo'}).click();
  await dialog.getByRole('button',{name:'Approve entry',exact:true}).click();
  await expect(page.getByText('Time entry approved.')).toBeVisible();
  await expect(page.getByRole('cell',{name:'Approved',exact:true})).toBeVisible();
  await page.getByRole('combobox',{name:'Status',exact:true}).selectOption('pending');
  await expect(page.getByText('No time entries found')).toBeVisible();
  await page.getByRole('button',{name:'Switch to dark mode'}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.reload();
  await expect(page.getByRole('heading',{name:'Time entries'})).toBeVisible();
  await page.getByRole('button',{name:'Sign out'}).click();
  await expect(page.getByRole('heading',{name:'Sign in to your workspace'})).toBeVisible();
});

test('creates, updates and cancels shifts, then groups and downloads a report at tablet size',async({page})=>{
  await page.setViewportSize({width:900,height:850});const calls=await mock(page);await login(page);
  await page.getByRole('button',{name:'Shifts & reports',exact:true}).click();
  await page.getByRole('button',{name:'New shift'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('combobox',{name:'Employee',exact:true}).selectOption('worker-1');
  await dialog.getByLabel('Planned start').fill(today+'T17:30');
  await dialog.getByLabel('Planned end').fill(today+'T19:30');
  await dialog.getByLabel('Location').fill('Branch 2');
  await dialog.getByRole('button',{name:'Create shift'}).click();
  await page.getByRole('button',{name:/Edit shift for Salma Demo/}).filter({hasText:'Branch 2'}).click();
  await dialog.getByLabel('Location').fill('Cairo East');
  await dialog.getByRole('button',{name:'Save shift'}).click();
  await page.getByRole('button',{name:/Edit shift for Salma Demo/}).filter({hasText:'Cairo East'}).click();
  await dialog.getByRole('button',{name:'Cancel shift'}).click();
  await dialog.getByRole('button',{name:'Confirm cancellation'}).click();
  await expect(page.getByText('Shift cancelled.')).toBeVisible();
  expect(calls.find(c=>c.path==='/shifts/s2'&&typeof c.body==='object'&&c.body&&'status' in c.body)?.body).toEqual({status:'cancelled'});
  await page.getByRole('button',{name:'Reports',exact:true}).click();
  await page.getByRole('combobox',{name:'Group by'}).selectOption('month');
  await expect(page.getByRole('table')).toBeVisible();
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export CSV'}).click()]);
  expect(download.suggestedFilename()).toMatch(/^time-tracker-.*\.csv$/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(900);
});
