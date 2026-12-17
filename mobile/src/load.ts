import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, messageOf } from './api';

export type LoadResult<T> = {data:T|null; initial:boolean; refreshing:boolean; error:string; refresh:()=>Promise<void>};
export function useLoad<T>(load:()=>Promise<T>, onExpired:()=>void): LoadResult<T> {
  const [data,setData]=useState<T|null>(null);
  const [initial,setInitial]=useState(true);
  const [refreshing,setRefreshing]=useState(false);
  const [error,setError]=useState('');
  const seq=useRef(0);
  const request=useCallback(async (clear:boolean)=>{
    const id=++seq.current;
    setError('');
    if(clear){setData(null);setInitial(true);setRefreshing(false);}
    else setRefreshing(true);
    try{
      const latest=await load();
      if(id===seq.current)setData(latest);
    }catch(err){
      if(id!==seq.current)return;
      if(err instanceof ApiError&&err.status===401)onExpired();
      else setError(messageOf(err));
    }finally{
      if(id===seq.current){setInitial(false);setRefreshing(false);}
    }
  },[load,onExpired]);
  useEffect(()=>{void request(true);return()=>{seq.current+=1;}},[request]);
  return {data,initial,refreshing,error,refresh:useCallback(()=>request(false),[request])};
}
