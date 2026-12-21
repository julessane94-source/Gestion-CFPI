import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return new Response("Method not allowed",{status:405,headers:cors});
 try{
  const auth=req.headers.get("Authorization")||"",url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY");
  const publicKey=Deno.env.get("VAPID_PUBLIC_KEY"),privateKey=Deno.env.get("VAPID_PRIVATE_KEY"),subject=Deno.env.get("VAPID_SUBJECT")||"mailto:admin@cfpisedhiou.sn";
  if(!url||!anon||!publicKey||!privateKey)throw new Error("Secrets VAPID_PUBLIC_KEY et VAPID_PRIVATE_KEY manquants dans Supabase.");
  const db=createClient(url,anon,{global:{headers:{Authorization:auth}}});
  const {data:{user},error:authError}=await db.auth.getUser();
  if(authError||!user)return new Response(JSON.stringify({error:"Unauthorized"}),{status:401,headers:{...cors,"Content-Type":"application/json"}});
  const {data:rows,error}=await db.from("push_subscriptions").select("endpoint,subscription").eq("user_id",user.id);
  if(error)throw error;
  webpush.setVapidDetails(subject,publicKey,privateKey);
  const results=await Promise.all((rows||[]).map(async row=>{try{await webpush.sendNotification(row.subscription,JSON.stringify({title:"CFPI · Notifications activées",body:"Les notifications en arrière-plan sont opérationnelles sur cet appareil.",url:"/"}));return true;}catch(err){if(err?.statusCode===404||err?.statusCode===410)await db.from("push_subscriptions").delete().eq("endpoint",row.endpoint);return false;}}));
  return new Response(JSON.stringify({sent:results.filter(Boolean).length,total:results.length}),{headers:{...cors,"Content-Type":"application/json"}});
 }catch(e){return new Response(JSON.stringify({error:e instanceof Error?e.message:"Push failed"}),{status:500,headers:{...cors,"Content-Type":"application/json"}});}
});