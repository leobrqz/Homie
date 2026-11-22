import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../core/db.js";
import type { RouteContext } from "../core/context.js";
import type { LocalActorContext } from "../../shared/core.js";
import { registerFieldRoutes } from "./routes.js";

let directory: string;
let db: ReturnType<typeof openDatabase>;
let app: FastifyInstance;
const actor = (householdId:string):LocalActorContext => ({householdId,memberId:`member-${householdId}`,timezone:"America/Sao_Paulo"});
let active = actor("home-a");

beforeEach(async()=>{
  directory=mkdtempSync(join(tmpdir(),"ourhome-fields-"));
  db=openDatabase(join(directory,"fields.sqlite"));
  for(const home of ["home-a","home-b"]){
    db.prepare("INSERT INTO households(id,name,timezone,created_at) VALUES(?,?,?,?)").run(home,home,"America/Sao_Paulo","2026-01-01T00:00:00.000Z");
    db.prepare("INSERT INTO members(id,household_id,name,created_at) VALUES(?,?,?,?)").run(`member-${home}`,home,"Morador","2026-01-01T00:00:00.000Z");
    for(const [id,kind] of [[`category-${home}`,"category"],[`unit-${home}`,"unit"]])db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES(?,?,?,?,?)").run(id,home,kind,id,"2026-01-01T00:00:00.000Z");
    db.prepare("INSERT INTO pantry_items(id,household_id,name,category_id,unit_id,tracked,essential,occasional_zero_alert,created_at,created_by_member_id) VALUES(?,?,?,?,?,1,0,0,?,?)").run(`item-${home}`,home,"Item",`category-${home}`,`unit-${home}`,"2026-01-01T00:00:00.000Z",`member-${home}`);
  }
  active=actor("home-a");
  app=Fastify();
  const context={db,requireActor:()=>active} as unknown as RouteContext;
  registerFieldRoutes(app,context);
});
afterEach(async()=>{await app.close();db.close();rmSync(directory,{recursive:true,force:true});});

describe("custom fields routes",()=>{
  it("validates 0 and false, keeps values through rename and archive",async()=>{
    const number=await app.inject({method:"POST",url:"/api/fields",payload:{scope:"item",label:"Peso",kind:"number"}});
    const boolean=await app.inject({method:"POST",url:"/api/fields",payload:{scope:"item",label:"Essencial no uso",kind:"boolean"}});
    expect(number.statusCode).toBe(200);expect(boolean.statusCode).toBe(200);
    const n=number.json<{id:string}>(), b=boolean.json<{id:string}>();
    const save=await app.inject({method:"PATCH",url:"/api/fields/values/item/item-home-a",payload:{values:{[n.id]:0,[b.id]:false}}});
    expect(save.statusCode).toBe(200);
    const renamed=await app.inject({method:"PATCH",url:`/api/fields/${n.id}`,payload:{label:"Peso atual"}});
    expect(renamed.statusCode).toBe(200);
    await app.inject({method:"PATCH",url:`/api/fields/${n.id}`,payload:{archived:true}});
    const values=await app.inject({method:"GET",url:"/api/fields/values/item/item-home-a"});
    expect(values.json()).toEqual({[n.id]:0,[b.id]:false});
    const list=await app.inject({method:"GET",url:"/api/fields?scope=item"});
    expect(list.json()).toEqual(expect.arrayContaining([expect.objectContaining({id:n.id,label:"Peso atual",archivedAt:expect.any(String)})]));
  });
  it("isolates definitions and record values by household",async()=>{
    const created=await app.inject({method:"POST",url:"/api/fields",payload:{scope:"item",label:"Nota",kind:"text"}});
    const field=created.json<{id:string}>();
    active=actor("home-b");
    const list=await app.inject({method:"GET",url:"/api/fields?scope=item"});
    expect(list.json()).toEqual([]);
    const foreignRecord=await app.inject({method:"GET",url:"/api/fields/values/item/item-home-a"});
    expect(foreignRecord.statusCode).toBe(404);
    const foreignField=await app.inject({method:"PATCH",url:"/api/fields/values/item/item-home-b",payload:{values:{[field.id]:"x"}}});
    expect(foreignField.statusCode).toBe(400);
  });
  it("rejects invalid dates and options from another field",async()=>{
    const select=await app.inject({method:"POST",url:"/api/fields",payload:{scope:"item",label:"Estado",kind:"select"}});
    const other=await app.inject({method:"POST",url:"/api/fields",payload:{scope:"item",label:"Outro",kind:"select"}});
    const field=select.json<{id:string}>(), otherField=other.json<{id:string}>();
    const option=await app.inject({method:"POST",url:`/api/fields/${otherField.id}/options`,payload:{label:"Aceito"}});
    const optionId=option.json<{id:string}>().id;
    const badOption=await app.inject({method:"PATCH",url:"/api/fields/values/item/item-home-a",payload:{values:{[field.id]:optionId}}});
    expect(badOption.statusCode).toBe(400);
    const date=await app.inject({method:"POST",url:"/api/fields",payload:{scope:"item",label:"Validade",kind:"date"}});
    const badDate=await app.inject({method:"PATCH",url:"/api/fields/values/item/item-home-a",payload:{values:{[date.json<{id:string}>().id]:"2025-02-29"}}});
    expect(badDate.statusCode).toBe(400);
  });
});

