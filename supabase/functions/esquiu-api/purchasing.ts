// Privileged routes called only after the existing admin-role check.
export async function purchasingApi(ctx: any) {
  const {route,method,req,user,origin,db,data,body,fail,text,cents,now,json,audit,latestStockSource,stockQuantity}=ctx;
  const base="/api/admin/replenishment/purchasing";
  if (!route.startsWith(base)) return null;
  const today = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Argentina/Buenos_Aires",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  async function all(q:any) {
    const out:any[]=[];
    for(let start=0;start<50000;start+=500) {
      const rows=await data(q().range(start,start+499));
      out.push(...rows);if(rows.length<500)return out;
    }
    fail(409,"La consulta excede el límite de esta versión.");
  }
  const uuid=(v:any)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const supplierId=(v:any)=>{if(!uuid(v))fail(400,"Proveedor inválido.");return v;};
  if(route===base && method==="GET") {
    const [suppliers,offers]=await Promise.all([
      all(()=>db.from("purchasing_suppliers").select("id,name,contact,whatsapp,email,website,terms,lead_days,min_order_cents,active").order("id")),
      all(()=>db.from("purchasing_offers").select("supplier_id,sku,supplier_code,purchase_cents,available,valid_until,updated_at").order("supplier_id").order("sku"))
    ]);
    return json({suppliers,offers},200,origin);
  }
  if(route===base+"/suppliers" && method==="PUT") {
    const p=await body(req,12000);
    const name=text(p.name,"el nombre del proveedor",180);
    const website=text(p.website||"","la página web",500,false);
    if(website){try{const u=new URL(website);if(u.protocol!=="https:"&&u.protocol!=="http:")throw Error();}catch{fail(400,"Ingresá una página web http(s) válida.");}}
    const whatsapp=text(p.whatsapp||"","WhatsApp",32,false).replace(/\D/g,"");
    if(whatsapp && !/^\d{8,15}$/.test(whatsapp)) fail(400,"Ingresá WhatsApp con código de país.");
    const email=text(p.email||"","el email",254,false);
    if(email&&!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email))fail(400,"Email inválido.");
    if(p.leadDays!=null&&(!Number.isInteger(p.leadDays)||p.leadDays<0||p.leadDays>365))fail(400,"Plazo inválido.");
    const row={name,website,whatsapp,email,contact:text(p.contact||"","el contacto",180,false),terms:text(p.terms||"","las condiciones",1500,false),lead_days:p.leadDays??null,min_order_cents:cents(p.minOrderCents??0,"el pedido mínimo"),active:p.active!==false,updated_at:now(),updated_by:user.email};
    const saved=p.id?await data(db.from("purchasing_suppliers").update(row).eq("id",supplierId(p.id)).select("id").single()):await data(db.from("purchasing_suppliers").insert(row).select("id").single());
    await audit(user,"purchasing-supplier",saved.id);return json({id:saved.id},200,origin);
  }
  if(route===base+"/offers" && method==="PUT") {
    const p=await body(req,500000),sid=supplierId(p.supplierId);
    const vendor=await data(db.from("purchasing_suppliers").select("id,active").eq("id",sid).maybeSingle());
    if(!vendor?.active)fail(409,"Proveedor inexistente o inactivo.");
    const {rows:source,sample}=await latestStockSource();
    if(sample)fail(409,"Importá stock real antes de asociar precios.");
    const items=new Map(source.map((r:any)=>[r.sku,r]));
    if(!Array.isArray(p.offers)||!p.offers.length||p.offers.length>1000)fail(400,"Cargá entre 1 y 1000 precios.");
    const seen=new Set();
    const rows=p.offers.map((o:any)=>{
      const sku=text(o.sku,"el ID del producto",80);
      if(!items.has(sku)||seen.has(sku))fail(400,"ID inexistente o repetido: "+sku);
      seen.add(sku);
      const price=cents(o.purchaseCents,"el costo de compra");if(price<=0)fail(400,"El costo debe ser mayor que cero.");
      const valid=text(o.validUntil,"la vigencia",10);
      if(!/^\d{4}-\d{2}-\d{2}$/.test(valid)||!Number.isFinite(Date.parse(valid))||new Date(valid).toISOString().slice(0,10)!==valid||valid<today)fail(400,"Fecha de vigencia inválida o vencida.");
      if(typeof o.available!=="boolean")fail(400,"Confirmá disponibilidad.");
      return {supplier_id:sid,sku,supplier_code:text(o.supplierCode||"","el código del proveedor",100,false),purchase_cents:price,available:o.available,valid_until:valid,updated_at:now(),updated_by:user.email};
    });
    await data(db.from("purchasing_offers").upsert(rows,{onConflict:"supplier_id,sku"}));
    await audit(user,"purchasing-offers",sid,{count:rows.length});return json({saved:rows.length},200,origin);
  }
  if(route===base+"/drafts"&&method==="POST") {
    const p=await body(req,100000);
    if(!Array.isArray(p.items)||!p.items.length||p.items.length>200)fail(400,"Elegí hasta 200 artículos.");
    const {snapshot,rows,sample}=await latestStockSource();
    if(sample||!snapshot||snapshot.id!==p.snapshotId)fail(409,"Actualizá o importá el stock real antes de continuar.");
    const bySku=new Map(rows.map((r:any)=>[r.sku,r])),seen=new Set(),groups=new Map();
    const suppliers=await all(()=>db.from("purchasing_suppliers").select("id,name,active,min_order_cents").eq("active",true).order("id"));
    const vendors=new Map(suppliers.map((s:any)=>[s.id,s]));
    for(const item of p.items) {
      const sku=text(item.sku,"el ID",80),sid=supplierId(item.supplierId);
      if(seen.has(sku))fail(400,"Producto repetido: "+sku);seen.add(sku);
      const source:any=bySku.get(sku),vendor:any=vendors.get(sid);
      if(!source||!vendor)fail(409,"El producto o proveedor ya no está disponible.");
      const offer=await data(db.from("purchasing_offers").select("purchase_cents,available,valid_until").eq("supplier_id",sid).eq("sku",sku).maybeSingle());
      if(!offer?.available||offer.valid_until<today||Number(offer.purchase_cents)!==item.purchaseCents)fail(409,"La oferta cambió o venció: "+sku);
      const quantity=stockQuantity(item.quantity,"la cantidad a pedir",false);
      const group=groups.get(sid)||{supplierId:sid,supplier:vendor.name,minOrder:Number(vendor.min_order_cents),lines:[],totalCents:0};
      group.lines.push({sku,product_name:source.product_name,quantity,unit_price_cents:Number(offer.purchase_cents)});
      group.totalCents+=Math.round(quantity*Number(offer.purchase_cents));
      if(!Number.isSafeInteger(group.totalCents))fail(400,"Monto demasiado alto.");
      groups.set(sid,group);
    }
    for(const g of groups.values())if(g.totalCents<g.minOrder)fail(400,"El pedido a "+g.supplier+" no llega al mínimo del proveedor.");
    const orders=await data(db.rpc("esquiu_create_purchase_drafts",{p_snapshot:snapshot.id,p_groups:[...groups.values()],p_actor:user.email,p_time:now()}));
    await audit(user,"purchasing-drafts",snapshot.id,{count:orders.length});return json({orders,created:orders.length},201,origin);
  }
  fail(404,"Recurso de compras no encontrado.");
}
