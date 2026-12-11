// Unmounted reference adapter using parameterized SQL inside an injected database transaction.
// Provision neither database ownership nor runtime grants from this module.
const granted=`select 1 from hdms_focus_direct.owner_scope where operator_id=$1::uuid and route_id=$2 and direction=$3`;
const published=`
select d.id,d.direction_mode,d.geometry_revision,d.description,d.is_active,d.deleted_at,
 case when $2='FORWARD' then d.coordinates_json else d.reverse_coordinates_json end as explicit_line
from public.doh_detour_routes d
where d.id=$1 and d.is_active and d.deleted_at is null
 and (($2='FORWARD' and d.direction_mode in ('TWO_WAY','FORWARD_ONLY')) or
      ($2='REVERSE' and d.direction_mode in ('TWO_WAY','REVERSE_ONLY')))
 and (public.doh_detour_has_active_event_link(d.id,true) or nullif(d.flood_id_ref,'') is null
    or exists (select 1 from public.doh_flood_routes f where f.id=d.flood_id_ref and f.is_active and f.deleted_at is null))
`;
const readPair=`
select s.slot_id,s.slot_version,s.batch,r.receipt_version,r.receipt
from (select $1::text as route_id,$2::text as direction) k
left join hdms_focus_direct.slot s using(route_id,direction)
left join hdms_focus_direct.receipt r on r.route_id=k.route_id and r.direction=k.direction
 and r.slot_id=s.slot_id
`;
// Bind already-serialized JSON as text so postgres.js does not encode it again.
const insertSlot=`insert into hdms_focus_direct.slot(route_id,direction,slot_id,slot_version,batch) values($1,$2,$3,1,$4::text::jsonb)
 on conflict(route_id,direction) do nothing returning slot_version`;
const updateSlot=`update hdms_focus_direct.slot set slot_version=slot_version+1,batch=$4::text::jsonb
 where route_id=$1 and direction=$2 and slot_id=$3 and slot_version=$5 returning slot_version`;
const insertReceipt=`insert into hdms_focus_direct.receipt(route_id,direction,slot_id,receipt_version,receipt) values($1,$2,$3,1,$4::text::jsonb)
 on conflict(route_id,direction) do nothing returning receipt_version`;
const updateReceipt=`update hdms_focus_direct.receipt set receipt_version=receipt_version+1,receipt=$4::text::jsonb
 where route_id=$1 and direction=$2 and slot_id=$3 and receipt_version=$5 returning receipt_version`;
const row=async(tx,sql,parameters)=>(await tx.query(sql,parameters)).rows[0]??null;

export function createDirectFocusPostgres({db,readEligibilityWitness}) {
  if(typeof db?.transaction!=="function"||typeof readEligibilityWitness!=="function")return null;
  return {
    transaction(mode,work) {
      return db.transaction(mode,tx=>work({
        async authorizeOwnerScope(owner,scope) {
          if(typeof owner?.userId!=="string"||!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(owner.userId))return false;
          return !!await row(tx,granted,[owner.userId,scope.routeId,scope.direction]);
        },
        readExactPublishedRoute:scope=>row(tx,published,[scope.routeId,scope.direction]),
        readEligibilityWitness:scope=>readEligibilityWitness({tx,key:scope}),
        async readDirectSlotAndReceipt(scope) {
          const r=await row(tx,readPair,[scope.routeId,scope.direction]);
          if(!r)return null;
          return {slot:r.slot_id ? {id:r.slot_id,batch:r.batch} : null,slotVersion:Number(r.slot_version??0),
            receipt:r.receipt??null,receiptVersion:Number(r.receipt_version??0)};
        },
        async commitDirectBoth({scope,slot,receipt,expectedSlotVersion,expectedReceiptVersion}) {
          if(mode.readOnly||mode.isolation!=="SERIALIZABLE")throw Error("transaction_scope");
          const a=[scope.routeId,scope.direction,slot.id,JSON.stringify(slot.batch)];
          const b=[scope.routeId,scope.direction,slot.id,JSON.stringify(receipt)];
          const saved=await row(tx,expectedSlotVersion===0?insertSlot:updateSlot,expectedSlotVersion===0?a:[...a,expectedSlotVersion]);
          if(Number(saved?.slot_version)!==expectedSlotVersion+1)throw Error("slot_cas");
          const reviewed=await row(tx,expectedReceiptVersion===0?insertReceipt:updateReceipt,expectedReceiptVersion===0?b:[...b,expectedReceiptVersion]);
          if(Number(reviewed?.receipt_version)!==expectedReceiptVersion+1)throw Error("receipt_cas");
          return {draftVersion:Number(saved.slot_version),receiptVersion:Number(reviewed.receipt_version)};
        },
      }));
    },
  };
}

const privateGranted = `select 1 where hdms_focus_operator.has_scope($1::uuid,$2,$3)`;
const privateRoute = `select * from hdms_focus_operator.read_eligible_route($1::uuid,$2,$3)`;
const readPrivateSlot = `select slot_version, saved from hdms_focus_operator.slot where route_id=$1 and direction=$2`;
const createPrivateSlot = `insert into hdms_focus_operator.slot(route_id,direction,slot_version,saved) values($1,$2,1,$3::text::jsonb)
 on conflict(route_id,direction) do nothing returning slot_version`;
const updatePrivateSlot = `update hdms_focus_operator.slot set slot_version=slot_version+1,saved=$3::text::jsonb
 where route_id=$1 and direction=$2 and slot_version=$4 returning slot_version`;

export function createPrivateFocusPostgres({db}) {
  if(typeof db?.transaction!=="function")return null;
  return {transaction(mode,work){
    return db.transaction(mode,tx=>{
      let authorized;
      const scopeValues=scope=>{
        if(authorized?.routeId!==scope.routeId||authorized?.direction!==scope.direction)
          throw Error("private_focus_scope");
        return [scope.routeId,scope.direction];
      };
      return work({
        async authorizeOwnerScope(owner,scope) {
          authorized=undefined;
          if(typeof owner?.userId!=="string"||!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(owner.userId))return false;
          if(!await row(tx,privateGranted,[owner.userId,scope.routeId,scope.direction]))return false;
          authorized={...scope,operatorId:owner.userId};
          return true;
        },
        async readEligibleRoute(scope) {
          const current=await row(tx,privateRoute,[authorized?.operatorId,...scopeValues(scope)]);
          const raw=current?.geometry_revision;
          // postgres.js exposes bigint columns as decimal strings by default.
          const revision=typeof raw==="string"&&/^[1-9][0-9]{0,15}$/.test(raw)?Number(raw):raw;
          return Number.isSafeInteger(revision)&&revision>0 ? {...current,geometry_revision:revision} : null;
        },
        async readPrivateSlot(scope) {
          const current=await row(tx,readPrivateSlot,scopeValues(scope));
          return current?{version:Number(current.slot_version),saved:current.saved}:{version:0};
        },
        async compareAndSavePrivateSlot(scope,version,saved) {
          if(mode.readOnly||mode.isolation!=="SERIALIZABLE")throw Error("transaction_scope");
          const args=[...scopeValues(scope),JSON.stringify(saved)];
          const result=await row(tx,version===0?createPrivateSlot:updatePrivateSlot,version===0?args:[...args,version]);
          return result?Number(result.slot_version):null;
        }
      });
    });
  }};
}

