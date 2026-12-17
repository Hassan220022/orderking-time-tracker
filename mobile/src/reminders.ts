import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { serverNow, type Entry, type Rule, type Shift } from './api';
import { netSeconds } from './clock';

const storageKey='orderking.timetracker.reminders.v1';
const namespace='orderking-local-clock';
const channelId='clock-reminders';
const supported=Platform.OS==='ios'||Platform.OS==='android';
export const supportsReminders=supported;
const notifications = () => import('expo-notifications');

export async function remindersEnabled() {
  return supported && await SecureStore.getItemAsync(storageKey)==='on';
}
export async function setRemindersEnabled(enabled: boolean) {
  if (!supported) return false;
  if (!enabled) {
    await SecureStore.deleteItemAsync(storageKey);
    await cancelReminders();
    return false;
  }
  const n=await notifications();
  if (Platform.OS==='android') await n.setNotificationChannelAsync(channelId,{name:'Shift and break reminders',importance:n.AndroidImportance.DEFAULT});
  const state=await n.getPermissionsAsync();
  const allowed=state.granted || (await n.requestPermissionsAsync()).granted;
  if (!allowed) return false;
  n.setNotificationHandler({handleNotification:async()=>({shouldShowBanner:true,shouldShowList:true,shouldPlaySound:false,shouldSetBadge:false})});
  await SecureStore.setItemAsync(storageKey,'on');
  return true;
}
export async function cancelReminders() {
  if (!supported) return;
  const n=await notifications();
  const existing=await n.getAllScheduledNotificationsAsync();
  await Promise.all(existing.filter(item=>item.content.data?.namespace===namespace).map(item=>n.cancelScheduledNotificationAsync(item.identifier)));
}

let queue=Promise.resolve();
export function syncReminders(enabled:boolean, shifts:Shift[], entry:Entry|null, rules:Rule[]) {
  queue=queue.catch(()=>{}).then(async()=>{
    if (!supported) return;
    if (!enabled) { await cancelReminders(); return; }
    const n=await notifications();
    if (!(await n.getPermissionsAsync()).granted) return;
    n.setNotificationHandler({handleNotification:async()=>({shouldShowBanner:true,shouldShowList:true,shouldPlaySound:false,shouldSetBadge:false})});
    const now=serverNow();
    const desired = new Map<string,{label:string;body:string;date:number}>();
    for(const shift of shifts.filter(s=>s.status!=='cancelled').slice(0,16)){
      const date=Date.parse(shift.planned_start)-15*60_000;
      if(date>now+5000)desired.set(`shift:${shift.id}:${date}`,{label:'Your shift starts in 15 minutes',body:shift.location||'Open Time Tracker to view your shift.',date});
    }
    if(entry&&!entry.clock_out&&!entry.breaks.some(b=>!b.end_at)){
      const took=entry.breaks.reduce((total,b)=>total+(b.end_at?Date.parse(b.end_at)-Date.parse(b.start_at):0),0);
      const worked=netSeconds(entry.clock_in,entry.breaks,now)*1000;
      const rule=[...rules].sort((a,b)=>a.min_work_minutes-b.min_work_minutes).find(r=>r.required_break_minutes*60_000>took && r.min_work_minutes*60_000-worked>5000);
      if(rule){
        const date=Date.parse(entry.clock_in)+took+rule.min_work_minutes*60_000;
        desired.set(`break:${entry.id}:${date}`,{label:'A break is due',body:`Your shift calls for a ${rule.required_break_minutes}-minute break.`,date});
      }
    }
    const existing=(await n.getAllScheduledNotificationsAsync()).filter(item=>item.content.data?.namespace===namespace);
    for(const item of existing){
      const key=item.content.data?.key;
      if(typeof key==='string'&&desired.has(key)){desired.delete(key);continue;}
      await n.cancelScheduledNotificationAsync(item.identifier);
    }
    for(const [key,value] of desired){
      const localDate=value.date-(serverNow()-Date.now());
      await n.scheduleNotificationAsync({
        content:{title:value.label,body:value.body,data:{namespace,key}},
        trigger:{type:n.SchedulableTriggerInputTypes.DATE,date:new Date(localDate),channelId},
      });
    }
  });
  return queue;
}
