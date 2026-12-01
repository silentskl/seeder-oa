import {all} from "./db";
export type EntityBank={id:string;bank_name:string;bank_account:string;bank_swift:string};
export function listEntityBanks(entityId:string){
 return all<EntityBank>("SELECT id,bank_name,bank_account,bank_swift FROM oa_entity_bank_account WHERE entity_id=? AND active=1 ORDER BY created_at,id",[entityId]);
}
