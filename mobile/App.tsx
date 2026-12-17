import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, Text, View, useColorScheme } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import { AuthScreen } from './src/Auth';
import { ClockScreen, HistoryScreen, ProfileScreen, ScreenBody, ShiftsScreen, type ClockSnapshot } from './src/Screens';
import { api, ApiError, messageOf, type Profile, type Session } from './src/api';
import { recoveryToken } from './src/clock';
import { remindersEnabled, setRemindersEnabled, supportsReminders, syncReminders } from './src/reminders';
import { readSession,storeSession } from './src/session';
import { Button, Heading, Icon, Notice, Skeleton, ThemeContext, styles, themes, usePalette, type IconName } from './src/ui';

type Tab='clock'|'shifts'|'history'|'profile';
type Theme='system'|'light'|'dark';
const tabs:{key:Tab;label:string;icon:IconName;active:IconName}[]=[
  {key:'clock',label:'Clock',icon:'time-outline',active:'time'},
  {key:'shifts',label:'Shifts',icon:'calendar-outline',active:'calendar'},
  {key:'history',label:'History',icon:'list-outline',active:'list'},
  {key:'profile',label:'Profile',icon:'person-outline',active:'person'},
];
const themeKey='orderking.timetracker.theme.v1';

export default function App() {
  return <SafeAreaProvider><Root/></SafeAreaProvider>;
}
function Root() {
  const deviceTheme=useColorScheme();
  const [theme,setTheme]=useState<Theme>('system');
  const selectedTheme=theme==='system'?deviceTheme==='dark'?'dark':'light':theme;
  const p=themes[selectedTheme];
  const [session,setSession]=useState<Session|null>(null);
  const [profile,setProfile]=useState<Profile|null>(null);
  const [tab,setTab]=useState<Tab>('clock');
  const [current,setCurrent]=useState<ClockSnapshot|null>(null);
  const [boot,setBoot]=useState(true);
  const [profileBusy,setProfileBusy]=useState(false);
  const [profileError,setProfileError]=useState('');
  const [notice,setNotice]=useState<string|null>(null);
  const [recovery,setRecovery]=useState<string|null>(null);
  const [reminders,setReminders]=useState(false);
  const [reminderError,setReminderError]=useState('');
  const epoch=useRef(0);

  const endSession=useCallback((message:string|null)=>{
    epoch.current++;
    setSession(null);setProfile(null);setCurrent(null);setTab('clock');setProfileError('');setProfileBusy(false);setNotice(message);
    setReminders(false);setReminderError('');
    void storeSession(null).catch(()=>{setNotice('Signed out here, but the device could not clear the saved session. Sign in again or clear the app data.');});
    if(supportsReminders)void setRemindersEnabled(false).catch(()=>{});
  },[]);
  const onExpired=useCallback(()=>endSession('Your session expired. Sign in again.'),[endSession]);
  const onLogin=useCallback(async (next:Session)=>{
    await storeSession(next);
    epoch.current++;
    setNotice(null);setSession(next);setProfile(null);setTab('clock');
  },[]);
  const onSignOut=useCallback(()=>endSession('You’ve signed out.'),[endSession]);

  useEffect(()=>{
    let live=true;
    const initialEpoch=epoch.current;
    void readSession().then(saved=>{
      if(!live||initialEpoch!==epoch.current)return;
      if(saved&&saved.expires_at*1000>Date.now())setSession(saved);
      else if(saved)onExpired();
    }).catch(()=>{if(live)setNotice('Could not load the saved session. Sign in again.');}).finally(()=>{if(live)setBoot(false);});
    if(Platform.OS!=='web')void SecureStore.getItemAsync(themeKey).then(saved=>{
      if(live&&(saved==='dark'||saved==='light'||saved==='system'))setTheme(saved);
    }).catch(()=>{});
    if(supportsReminders)void remindersEnabled().then(enabled=>{if(live&&initialEpoch===epoch.current)setReminders(enabled);}).catch(()=>{});
    return()=>{live=false;};
  },[onExpired]);

  useEffect(()=>{
    if(Platform.OS==='web')return;
    let live=true;
    function accept(url:string|null){
      if(!url||!live)return;
      const token=recoveryToken(url);
      if(token){
        endSession(null);setRecovery(token);
      }else if(url.startsWith('timetracker://reset-password')||url.startsWith('timetracker:///reset-password')){
        setNotice('This reset link is invalid or expired. Request a new password reset.');
      }
    }
    void Linking.getInitialURL().then(accept).catch(()=>{});
    const listener=Linking.addEventListener('url',({url})=>accept(url));
    return()=>{live=false;listener.remove();};
  },[endSession]);

  useEffect(()=>{
    if(!session)return;
    const check=()=>{if(session.expires_at*1000<=Date.now())onExpired();};
    const timer=setTimeout(check,Math.min(Math.max(0,session.expires_at*1000-Date.now()),2_147_000_000));
    const listener=AppState.addEventListener('change',active=>{if(active==='active')check();});
    return()=>{clearTimeout(timer);listener.remove();};
  },[session,onExpired]);

  const getProfile=useCallback(async()=>{
    if(!session)return;
    const id=epoch.current;
    setProfileBusy(true);setProfileError('');
    try{
      const data=await api<Profile>('/auth/me',{token:session.access_token});
      if(id===epoch.current)setProfile(data);
    }catch(err){
      if(id!==epoch.current)return;
      if(err instanceof ApiError&&err.status===401)onExpired();
      else setProfileError(messageOf(err));
    }finally{
      if(id===epoch.current)setProfileBusy(false);
    }
  },[session,onExpired]);
  useEffect(()=>{void getProfile();},[getProfile]);

  useEffect(()=>{
    if(!supportsReminders||!profile||!current)return;
    void syncReminders(reminders,current.shifts,current.entry,current.rules).catch(()=>setReminderError('Could not schedule reminders. Check device notification settings and try again.'));
  },[current,profile,reminders]);

  async function updateReminders(enabled:boolean){
    setReminderError('');
    const id=epoch.current;
    try{
      const actual=await setRemindersEnabled(enabled);
      if(id!==epoch.current){if(actual)await setRemindersEnabled(false);return false;}
      setReminders(actual);
      if(enabled&&!actual)setReminderError('Allow notifications in your device settings before enabling reminders.');
      return actual;
    }catch{
      setReminderError('Could not update reminders. Try again.');
      return false;
    }
  }
  const updateTheme=(next:Theme)=>{
    setTheme(next);
    if(Platform.OS!=='web')void SecureStore.setItemAsync(themeKey,next).catch(()=>{});
  };
  return <ThemeContext.Provider value={p}>
    <SafeAreaView style={{flex:1,backgroundColor:p.bg}} edges={['top','bottom','left','right']}>
      <StatusBar style={selectedTheme==='dark'?'light':'dark'}/>
      {boot?<ScreenBody><Heading headline="Time Tracker"/><Skeleton label="Checking session"/></ScreenBody>
      :!session||recovery?<AuthScreen recovery={recovery} onClearRecovery={()=>setRecovery(null)} onLogin={onLogin} sessionNotice={notice}/>
      :!profile?<ScreenBody>
        <Heading headline="Your workspace" subtitle="Loading your employee profile."/>
        {profileBusy||!profileError?<Skeleton label="Loading employee profile"/>:<Notice message={profileError} onRetry={()=>void getProfile()}/>}
        <Button label="Sign out" variant="line" onPress={onSignOut}/>
      </ScreenBody>
      :<>
        {tab==='clock'?<ClockScreen token={session.access_token} profile={profile} onSnapshot={setCurrent} onExpired={onExpired}
          onShiftList={()=>setTab('shifts')} onHistory={()=>setTab('history')}/>:null}
        {tab==='shifts'?<ShiftsScreen token={session.access_token} onExpired={onExpired}/>:null}
        {tab==='history'?<HistoryScreen token={session.access_token} onExpired={onExpired}/>:null}
        {tab==='profile'?<ProfileScreen token={session.access_token} profile={profile} onExpired={onExpired} onProfile={setProfile} onSignOut={onSignOut}
          theme={theme} onTheme={updateTheme} reminders={reminders} onReminders={updateReminders} reminderError={reminderError}/>:null}
        <TabBar selected={tab} onSelect={setTab}/>
      </>}
    </SafeAreaView>
  </ThemeContext.Provider>;
}

function TabBar({selected,onSelect}:{selected:Tab;onSelect:(tab:Tab)=>void}){
  const p=usePalette();
  return <View style={{backgroundColor:p.surface,borderTopWidth:1,borderColor:p.border,alignItems:'center',paddingHorizontal:7}} accessibilityRole="tablist">
    <View style={{width:'100%',maxWidth:580,flexDirection:'row',paddingVertical:6}}>
      {tabs.map(tab=>{
        const active=selected===tab.key;
        return <Pressable key={tab.key} testID={`tab-${tab.key}`} accessibilityLabel={tab.label} accessibilityRole="tab" accessibilityState={{selected:active}}
          onPress={()=>onSelect(tab.key)} style={({pressed})=>({minHeight:54,flex:1,alignItems:'center',justifyContent:'center',gap:4,opacity:pressed?.7:1})}>
          <View style={[styles.iconCircle,{width:39,height:26,borderRadius:15,backgroundColor:active?p.soft:'transparent'}]}>
            <Icon name={active?tab.active:tab.icon} color={active?p.forest:p.subtle} size={18}/>
          </View>
          <Text style={{fontSize:12,fontWeight:active?'800':'600',color:active?p.forest:p.subtle}}>{tab.label}</Text>
        </Pressable>;
      })}
    </View>
  </View>;
}
