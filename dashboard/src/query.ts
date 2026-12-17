import { useCallback,useEffect,useState } from 'react';
import { ApiError,request,type Session } from './api';
export function useQuery<T>(path:string|null, session:Session, invalidation:number, onExpired:()=>void, keepPrevious=false) {
  const [attempt,setAttempt]=useState(0);
  const queryKey=path===null?'':`${path}|${attempt}|${invalidation}`;
  const [state,setState]=useState<{key:string;path?:string;value?:T;error?:string}>({key:''});
  const retry=useCallback(()=>setAttempt(x=>x+1),[]);
  useEffect(()=>{
    if(!path)return;
    const controller=new AbortController();
    request<T>(path,{session,signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setState({key:queryKey,path,value})}).catch((err:unknown)=>{
      if(controller.signal.aborted)return;
      if(err instanceof ApiError&&err.status===401){onExpired();return;}
      setState({key:queryKey,path,error:err instanceof Error?err.message:'Please try again.'});
    });
    return ()=>controller.abort();
  },[path,queryKey,session,onExpired]);
  const settled=state.key===queryKey;
  const value=settled||(keepPrevious&&state.path===path)?state.value:undefined;
  return {value,error:settled?state.error:undefined,loading:!!path&&!settled&&value===undefined,retry};
}
