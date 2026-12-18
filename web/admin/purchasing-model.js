// Pure rules shared by the purchasing UI and tests. No external services.
export const normalize = value => String(value ?? '').trim().toUpperCase().normalize('NFC');
export const currentDay = () => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function matchCatalog(items,row) {
  const id=String(row.id??'').trim();
  if(id) {
    const found=items.filter(item=>String(item.sku)===id);
    if(found.length!==1)return null;
    const item=found[0],code=normalize(row.code),brand=normalize(row.brand);
    if(code&&normalize(item.productCode||item.sku)!==code)return null;
    if(brand&&normalize(item.brand)!==brand)return null;
    return item;
  }
  const code=normalize(row.code),brand=normalize(row.brand);
  if(!brand||!code)return null;
  const matches=items.filter(item=>normalize(item.brand)===brand&&normalize(item.productCode||item.sku)===code);
  return matches.length===1?matches[0]:null;
}
export function classifyStock(item) {
  if(item.stock==null||!Number.isFinite(Number(item.stock)))return 'unknown';
  if(Number(item.stock)<=0)return 'critical';
  if(item.minStock==null)return 'unconfigured';
  return Number(item.stock)<=Number(item.minStock)?'low':'ok';
}
export function suggestedQuantity(item) {
  const rule=Number(item.suggestedQty);
  if(item.suggestedQty!=null&&Number.isFinite(rule)&&rule>0)return rule;
  if(item.minStock==null||item.stock==null||!['critical','low'].includes(classifyStock(item)))return null;
  const minimum=Number(item.minStock);
  if(!Number.isFinite(minimum)||minimum<=0)return null;
  return Math.max(1,Math.ceil(minimum*2-Number(item.stock)));
}
export function availableOffers(item,offers,suppliers,today=currentDay()) {
  const vendors=new Map(suppliers.filter(s=>s.active).map(s=>[s.id,s]));
  return offers.filter(o=>o.sku===item.sku&&vendors.has(o.supplier_id)&&o.available&&o.valid_until>=today&&Number(o.purchase_cents)>0).map(o=>({...o,vendor:vendors.get(o.supplier_id)})).sort((a,b)=>Number(a.purchase_cents)-Number(b.purchase_cents)||(a.vendor.lead_days??999)-(b.vendor.lead_days??999)||a.vendor.name.localeCompare(b.vendor.name));
}
export function purchaseRows(stock,offers,suppliers,today=currentDay()) {
  const open=new Set((stock.orders??[]).filter(o=>!['received','cancelled'].includes(o.status)).flatMap(o=>o.items.map(i=>i.sku)));
  return (stock.items??[]).map(item=>({...item,level:classifyStock(item),suggested:suggestedQuantity(item),options:availableOffers(item,offers,suppliers,today),alreadyOrdered:open.has(item.sku)})).filter(i=>['critical','low','unknown','unconfigured'].includes(i.level)).sort((a,b)=>({critical:0,low:1,unknown:2,unconfigured:3}[a.level]-{critical:0,low:1,unknown:2,unconfigured:3}[b.level])||a.name.localeCompare(b.name));
}
export function priceCents(value) {
  if(typeof value==='number'){if(!Number.isFinite(value)||value<=0)throw Error('Precio inválido.');return Math.round(value*100);}
  const s=String(value??'').trim().replace(/[$\s]/g,'');
  if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+|\d+\.\d{1,2})(?:,\d{1,2})?$/.test(s))throw Error('Precio inválido: '+value);
  const n=Number(s.includes(',')?s.replace(/\./g,'').replace(',','.'):s.replace(/\.(?=\d{3}(?:\.|$))/g,''));
  if(!Number.isFinite(n)||n<=0)throw Error('Precio inválido: '+value);
  return Math.round(n*100);
}
