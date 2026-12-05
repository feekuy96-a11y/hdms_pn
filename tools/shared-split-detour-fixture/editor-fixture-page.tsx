"use client";
import { DividedDetourLocalEditor, type SharedSplitWorkspace } from "@/components/admin/tabs/DividedDetourLocalEditor";
const map = {detourDirectionMode:"TWO_WAY" as const,startLat:6,startLon:101,endLat:6.01,endLon:101.01,revStartLat:6.03,revStartLon:101.03,revEndLat:6.02,revEndLon:101.02,draftCoordinates:[[101,6],[101.01,6.01]] as [number,number][],draftReverseCoordinates:[[101.03,6.03],[101.02,6.02]] as [number,number][]};
const reverse = {start:"6.03, 101.03",end:"6.02, 101.02",path:"6.03, 101.03\n6.02, 101.02",routeNote:"เดิมขากลับ"};
const shared:SharedSplitWorkspace={initial:{reverse:{revision:4,value:reverse}},save: async input=>{
const response=await fetch("/shared-split-fixture-response",{method:"POST",body:JSON.stringify(input)});
if(!response.ok) throw Error("fixture write failed"); return response.json();
}};
export default function TestPage(){return <DividedDetourLocalEditor map={map} shared={shared}/>;}
