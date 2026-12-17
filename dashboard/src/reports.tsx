import { useState } from 'react';
import { Download, FileBarChart2 } from 'lucide-react';
import { request,qs,type Report,type Employee } from './api';
import { useQuery } from './query';
import { addDays,compactHours,dayKey,prettyDate,startWeek } from './time';
import { type WorkspaceProps } from './entries';
import { Busy,Empty,Failure,Skeleton } from './ui';

export function Reports({session,revision,expired,changed,failed}:WorkspaceProps){
  const week=startWeek(dayKey());
  const [from,setFrom]=useState(week),[to,setTo]=useState(addDays(week,6));
  const [group,setGroup]=useState<'day'|'week'|'month'>('day');
  const [employee,setEmployee]=useState('');
  const [busy,setBusy]=useState(false);
  const people=useQuery<{items:Employee[]}>('/employees',session,0,expired);
  const valid=!!from&&!!to&&from<=to;
  const filter=qs({from,to,group_by:group,employee_id:employee});
  const report=useQuery<Report>(valid?'/reports/summary'+filter:null,session,revision,expired);
  async function exportCSV(){
    setBusy(true);
    try{
      const blob=await request<Blob>('/reports/export'+filter,{session,as:'blob'});
      const link=document.createElement('a');
      link.href=URL.createObjectURL(blob);
      link.download=`time-tracker-${from}-to-${to}.csv`;
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      changed('Report exported as CSV.');
    }catch(e){failed(e instanceof Error?e.message:'Could not export report.');}finally{setBusy(false);}
  }
  const rows=report.value?.items??[];
  return <section className="panel">
    <div className="panel-head"><div><h2>Attendance report</h2><p>Compare worked hours, overtime, and late arrivals across a date range.</p></div>
    <button className="btn btn-primary" onClick={()=>void exportCSV()} disabled={!valid||busy||report.loading||!!report.error}>{busy?<Busy>Exporting</Busy>:<><Download size={17}/>Export CSV</>}</button></div>
    <div className="filters report-filters">
      <label className="field">From date<input type="date" value={from} onChange={e=>setFrom(e.target.value)} /></label>
      <label className="field">To date<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label>
      <label className="field">Group by<select value={group} onChange={e=>setGroup(e.target.value as typeof group)}><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option></select></label>
      <label className="field">Employee<select value={employee} disabled={people.loading} onChange={e=>setEmployee(e.target.value)}><option value="">All employees</option>{people.value?.items.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
    </div>
    {people.error&&<Failure error={people.error} onRetry={people.retry}/>}
    {!valid?<p className="form-error m-5" role="alert">Enter a start date and an end date on or after it.</p>:report.loading?<Skeleton rows={6}/>:report.error?<Failure error={report.error} onRetry={report.retry}/>:!rows.length?<Empty title="No activity in this date range" body="Try a wider range or select all employees."/>:<>
      <div className="table-scroll"><table><thead><tr><th scope="col">Period</th><th scope="col">Hours worked</th><th scope="col">Overtime</th><th scope="col">Late arrivals</th></tr></thead><tbody>
      {rows.map(r=><tr key={r.period}><td><div className="flex items-center gap-2"><FileBarChart2 size={15}/><strong>{group==='month'&&/^\d{4}-\d{2}/.test(r.period)?prettyDate(r.period.slice(0,7)+'-01',{month:'long',year:'numeric',timeZone:'UTC'}):/^\d{4}-\d{2}-\d{2}/.test(r.period)?prettyDate(r.period):r.period}</strong></div></td><td>{compactHours(r.hours)}</td><td>{compactHours(r.overtime_hours)}</td><td>{r.late_arrivals}</td></tr>)}
      </tbody><tfoot><tr><th scope="row">Total</th><td>{compactHours(rows.reduce((n,r)=>n+r.hours,0))}</td><td>{compactHours(rows.reduce((n,r)=>n+r.overtime_hours,0))}</td><td>{rows.reduce((n,r)=>n+r.late_arrivals,0)}</td></tr></tfoot></table></div>
    </>}
  </section>;
}
