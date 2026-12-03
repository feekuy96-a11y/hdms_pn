import { mkdir, writeFile } from "node:fs/promises";
if(process.env.CI!=="true"||process.env.HDMS_E2E_ISOLATED_BUILD!=="1"||process.env.HDMS_QA_TURN_PUBLICATION_REVIEW!=="1")
  throw new Error("Disposable only");
const page=`"use client";
import { useState } from "react";
import { ConfirmedTurnPublicationReview,type ConfirmedTurnReviewTransport } from "@/components/admin/tabs/ConfirmedTurnPublicationReview";

export default function Fixture(){
  const [state,setState]=useState<"NONE"|"REVIEWED"|"WITHDRAWN">("NONE");
  const [last,setLast]=useState("");
  const request:ConfirmedTurnReviewTransport=async input=>{
    if(input.action==="PREVIEW")return {version:state==="NONE"?0:state==="REVIEWED"?1:2,state,current:true,
      publicRevision:"a".repeat(64),staffFingerprint:"b".repeat(64),steps:[
        {id:"p1",number:1,instruction:"ไม่มีพิกัด",selectable:false,coordinate:null,selected:false},
        {id:"p2",number:2,instruction:"เลี้ยวซ้ายสมมุติ",selectable:true,coordinate:[101.205,6.8],selected:state==="REVIEWED"},
      ]};
    setLast(JSON.stringify(input));
    if(input.action==="REVIEW"){setState("REVIEWED");return {version:1,status:"REVIEWED"};}
    setState("WITHDRAWN");return {version:2,status:"WITHDRAWN"};
  };
  return <main><p>ทดสอบสมมุติเท่านั้น ไม่ส่งข้อมูล</p>
    <ConfirmedTurnPublicationReview enabled scope={{routeId:"DT-test",direction:"FORWARD",draftId:"D2-fixture"}} request={request}/>
    <output data-testid="qa-command">{last}</output></main>;
}`;
await mkdir("app/qa-confirmed-turn-review");
await writeFile("app/qa-confirmed-turn-review/page.tsx",page,{flag:"wx"});
