import { purchaseRows, matchCatalog, priceCents, currentDay } from './purchasing-model.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const currency=c=>c==null?'—':new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS'}).format(Number(c)/100);
const $=(s,root=document)=>root.querySelector(s);
const $$=(s,root=document)=>[...root.querySelectorAll(s)];
let api,toast,stock,db,tab='needs',editing=null,query='',level='all',vendorId='',preview=[],rejected=[],limit=60,selected=new Map(),busy=false;
const safeUrl=v=>{try{const u=new URL(v);return ['https:','http:'].includes(u.protocol)?esc(u.href):'';}catch{return '';}};
function root(){return $('#purchaseApp');}
function refresh(){if(root())root().innerHTML=body();}
function field(name,label,value='',type='text',attrs=''){return `<label class="pc-field">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${attrs}></label>`;}
const today=()=>currentDay();
function daysLater(days){const d=new Date();d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
const textLevel={critical:'Sin stock',low:'Stock bajo',unknown:'Sin dato',unconfigured:'Sin mínimo'};
export function setupPurchasing({api:request,toast:notify}){
  api=request;toast=notify;
  document.addEventListener('click',async e=>{
    const b=e.target.closest('#purchaseApp button');if(!b||b.type==='submit'||busy)return;
    try {
      if(b.dataset.pcTab){tab=b.dataset.pcTab;editing=null;preview=[];rejected=[];refresh();return;}
      if(b.hasAttribute('data-pc-add')){editing={};refresh();return;}
      if(b.dataset.pcEdit){editing=db.suppliers.find(s=>s.id===b.dataset.pcEdit);refresh();return;}
      if(b.hasAttribute('data-pc-cancel')){editing=null;refresh();return;}
      if(b.hasAttribute('data-pc-more')){limit+=60;refresh();return;}
      if(b.hasAttribute('data-pc-select')){for(const r of visibleRows().slice(0,limit))if(canOrder(r)&&r.suggested&&!selected.has(r.sku))selected.set(r.sku,{sku:r.sku,supplierId:r.options[0].supplier_id,purchaseCents:Number(r.options[0].purchase_cents),quantity:r.suggested});refresh();return;}
      if(b.hasAttribute('data-pc-clear')){selected.clear();refresh();return;}
      if(b.hasAttribute('data-pc-preview')){
        const file=$('#pcPriceFile').files[0],date=$('#pcValid').value,available=$('#pcAvailability').value==='yes';
        if(!file||!vendorId||!date)throw Error('Elegí proveedor, archivo y vigencia.');
        busy=true;b.disabled=true;
        try{const {valid,invalid}=await parsePrices(file,stock.items,date,available);preview=valid;rejected=invalid;refresh();}finally{busy=false;b.disabled=false;}return;
      }
      if(b.hasAttribute('data-pc-import')){
        if(rejected.length)throw Error('Corregí las filas rechazadas antes de importar.');
        if(!preview.length)throw Error('No hay precios válidos.');
        if(preview.length>1000)throw Error('Dividí la lista en archivos de hasta 1000 precios.');
        await run(b,async()=>{await api('replenishment/purchasing/offers',{method:'PUT',body:{supplierId:vendorId,offers:preview.map(({name,...o})=>o)}});preview=[];db=await api('replenishment/purchasing');toast('Lista de costos guardada.');refresh();});return;
      }
      if(b.hasAttribute('data-pc-drafts')){
        if(!selected.size)throw Error('Seleccioná productos con oferta vigente.');
        if(stock.sample||!stock.snapshot?.id)throw Error('Importá primero el stock real de ALEGON.');
        if(!confirm('Se crearán borradores de compra. No se enviará ningún pedido. ¿Continuar?'))return;
        await run(b,async()=>{const result=await api('replenishment/purchasing/drafts',{method:'POST',body:{snapshotId:stock.snapshot.id,items:[...selected.values()]}});selected.clear();toast(result.created+' borradores creados.');location.hash='#/replenishment?view=orders';});return;
      }
    }catch(error){toast(error.message||'No se pudo completar la operación.');}
  });
  document.addEventListener('submit',async e=>{
    const form=e.target;if(!form.matches('#pcSupplierForm,#pcOfferForm'))return;e.preventDefault();if(busy)return;
    const b=$('button[type=submit]',form);
    try{await run(b,async()=>{
      const f=Object.fromEntries(new FormData(form));
      if(form.id==='pcSupplierForm'){
        await api('replenishment/purchasing/suppliers',{method:'PUT',body:{...f,id:editing?.id||null,leadDays:f.leadDays===''?null:Number(f.leadDays),minOrderCents:f.minOrder===''||Number(f.minOrder)===0?0:priceCents(f.minOrder),active:f.active==='on'}});
        editing=null;toast('Proveedor guardado.');
      }else{
        const item=stock.items.find(i=>i.sku===f.sku);if(!item)throw Error('Seleccioná un artículo del stock.');
        await api('replenishment/purchasing/offers',{method:'PUT',body:{supplierId:f.supplierId,offers:[{sku:item.sku,supplierCode:f.supplierCode,purchaseCents:priceCents(f.price),available:f.available==='on',validUntil:f.validUntil}]}});
        toast('Costo de compra guardado.');
      }
      db=await api('replenishment/purchasing');refresh();
    });}catch(error){toast(error.message);}
  });
  document.addEventListener('change',e=>{
    if(!e.target.closest('#purchaseApp')||busy)return;
    const el=e.target;
    if(el.id==='pcLevel'){level=el.value;limit=60;refresh();}
    if(el.id==='pcVendor'){vendorId=el.value;preview=[];rejected=[];refresh();}
    if(el.matches('[data-pc-row]')) {
      const tr=el.closest('tr'),sku=el.dataset.pcRow,row=rows().find(r=>r.sku===sku),check=$('[data-pc-check]',tr),qty=Number($('[data-pc-qty]',tr).value),sid=$('[data-pc-offer]',tr).value,opt=row?.options.find(o=>o.supplier_id===sid);
      if(!check.checked){selected.delete(sku);updateSummary();return;}
      if(!opt||!Number.isFinite(qty)||qty<=0){check.checked=false;selected.delete(sku);updateSummary();toast('Completá cantidad y oferta válida.');return;}
      selected.set(sku,{sku,supplierId:sid,purchaseCents:Number(opt.purchase_cents),quantity:qty});updateSummary();
    }
  });
  document.addEventListener('input',e=>{
    if(e.target.id==='pcQuery'){query=e.target.value;limit=60;$('#pcRows').innerHTML=tableRows();$('#pcMore').hidden=visibleRows().length<=limit;}
  });
}
async function run(button,action){busy=true;button.disabled=true;try{await action();}finally{busy=false;button.disabled=false;}}
export async function renderPurchasing(stockData) {
  stock=stockData;selected.clear();preview=[];rejected=[];editing=null;
  try{db=await api('replenishment/purchasing');return `<div id="purchaseApp">${body()}</div>`;}
  catch(error){return `<div class="notice"><strong>No se pudo cargar Compras.</strong> ${esc(error.message)}. Verificá que el módulo de proveedores esté desplegado.</div>`;}
}
function rows(){return purchaseRows(stock,db.offers,db.suppliers);}
function visibleRows(){const q=query.toLowerCase().trim();return rows().filter(r=>(level==='all'||r.level===level)&&(!q||[r.sku,r.name,r.brand,r.productCode].some(x=>String(x??'').toLowerCase().includes(q))));}
const canOrder=r=>!stock.sample&&!r.alreadyOrdered&&['critical','low'].includes(r.level)&&r.options.length>0;
function body(){
  return `<div class="pc-nav">${[['needs','Reposición y comparador'],['suppliers','Proveedores'],['prices','Listas de precios']].map(([k,v])=>`<button class="btn ${tab===k?'':'outline'}" data-pc-tab="${k}">${v}</button>`).join('')}<a class="btn outline" href="#/replenishment?view=orders">Pedidos / historial</a></div>${tab==='suppliers'?suppliers():tab==='prices'?prices():needs()}`;
}
function needs(){
  const r=rows(),s=stock.snapshot;
  return `<div class="pc-sync"><strong>${stock.sample?'Muestra de prueba':s?'Última importación de ALEGON':'Sin stock importado'}</strong><span>${s?esc(new Date(s.importedAt).toLocaleString('es-AR')):'Importá una exportación real para habilitar pedidos.'}</span><a href="#/replenishment?view=import">Importar stock →</a></div>
  <div class="pc-kpis">${[['Sin stock',r.filter(i=>i.level==='critical').length,'critical'],['Bajo mínimo',r.filter(i=>i.level==='low').length,'low'],['Con oferta vigente',r.filter(canOrder).length,''],['En pedido abierto',r.filter(i=>i.alreadyOrdered).length,'']].map(([t,n,c])=>`<div class="pc-kpi ${c}"><span>${t}</span><strong>${n}</strong></div>`).join('')}</div>
  <section class="panel pc-panel"><div class="pc-head"><div><h2>Productos para reponer</h2><p class="muted">Comparación por costo unitario de compra informado. Flete y descuentos no incluidos; controlá las condiciones antes de enviar.</p></div><button class="btn outline" data-pc-select>Seleccionar sugeridos visibles</button></div>
  <div class="pc-filters"><input id="pcQuery" type="search" value="${esc(query)}" placeholder="Buscar ID, código, marca o producto" aria-label="Buscar"><select id="pcLevel"><option value="all">Todos los pendientes</option>${Object.entries(textLevel).map(([k,v])=>`<option value="${k}" ${level===k?'selected':''}>${v}</option>`).join('')}</select><a class="btn outline" href="#/replenishment?view=stock">Configurar mínimos</a></div>
  <div class="table-wrap"><table class="pc-table"><thead><tr><th>Elegir</th><th>Artículo</th><th>Stock / mín.</th><th>Estado</th><th>Precio y proveedor</th><th>Unid.</th></tr></thead><tbody id="pcRows">${tableRows()}</tbody></table></div><button id="pcMore" class="btn outline" data-pc-more ${visibleRows().length<=limit?'hidden':''}>Mostrar más</button>
  <div id="pcOrderSummary" class="pc-summary">${summary()}</div></section>`;
}
function tableRows(){return visibleRows().slice(0,limit).map(r=>{
  const chosen=selected.get(r.sku),option=chosen?.supplierId||r.options[0]?.supplier_id,disabled=!canOrder(r),key=esc(r.sku);
  return `<tr><td><input type="checkbox" aria-label="Elegir ${esc(r.name)}" data-pc-row="${key}" data-pc-check ${chosen?'checked':''} ${disabled?'disabled':''}></td><td><b>${esc(r.name)}</b><small>${key} · ${esc(r.brand)} ${esc(r.productCode||'')}</small></td><td>${r.stock==null?'—':esc(r.stock)} / ${r.minStock==null?'—':esc(r.minStock)}</td><td><span class="badge ${esc(r.level)}">${r.alreadyOrdered?'Pedido abierto':textLevel[r.level]}</span></td><td>${r.options.length?`<select data-pc-row="${key}" data-pc-offer ${disabled?'disabled':''} aria-label="Oferta de ${esc(r.name)}">${r.options.map(o=>`<option value="${esc(o.supplier_id)}" ${option===o.supplier_id?'selected':''}>${esc(o.vendor.name)} · ${currency(o.purchase_cents)}${o.vendor.lead_days==null?'':' · '+o.vendor.lead_days+' d'}</option>`).join('')}</select><small>${r.options.length} oferta(s) vigente(s)</small>`:'<span class="muted">Sin oferta vigente</span>'}</td><td><input data-pc-row="${key}" data-pc-qty type="number" step="0.001" min="0.001" aria-label="Pedir unidades de ${esc(r.name)}" value="${esc(chosen?.quantity??r.suggested??'')}" ${disabled?'disabled':''}></td></tr>`;
}).join('')||'<tr><td colspan="6" class="empty">No hay artículos para esos filtros.</td></tr>';}
function summary(){const groups=new Map();for(const i of selected.values())groups.set(i.supplierId,(groups.get(i.supplierId)||0)+Math.round(i.purchaseCents*i.quantity));let total=0;const details=[...groups].map(([id,amount])=>{total+=amount;const v=db.suppliers.find(s=>s.id===id);return `<span>${esc(v?.name)}: ${currency(amount)}${amount<Number(v?.min_order_cents)?' · No llega al mínimo':''}</span>`;}).join('');return `<div><b>${selected.size} artículos · ${currency(total)} estimados</b><small>${details||'Elegí artículos para preparar pedidos agrupados por proveedor.'}</small></div><button class="btn outline" data-pc-clear>Limpiar</button><button class="btn yellow" data-pc-drafts ${selected.size?'':'disabled'}>Crear borradores</button>`;}
function updateSummary(){const el=$('#pcOrderSummary');if(el)el.innerHTML=summary();}
function suppliers(){
  const editor=editing?`<form id="pcSupplierForm" class="panel pc-panel"><h2>${editing.id?'Editar proveedor':'Nuevo proveedor'}</h2><div class="pc-form">${field('name','Nombre',editing.name,'text','required maxlength="180"')}${field('contact','Contacto',editing.contact)}${field('whatsapp','WhatsApp con código de país',editing.whatsapp,'tel')}${field('email','Correo',editing.email,'email')}${field('website','Sitio web',editing.website,'url')}${field('leadDays','Plazo habitual (días)',editing.lead_days,'number','min="0" max="365"')}${field('minOrder','Compra mínima (ARS)',editing.min_order_cents==null?'':Number(editing.min_order_cents)/100,'number','min="0" step="0.01"')}<label class="pc-field">Condiciones de pago y envío<textarea name="terms" rows="3">${esc(editing.terms)}</textarea></label><label><input type="checkbox" name="active" ${editing.active===false?'':'checked'}> Proveedor activo</label></div><div class="pc-actions"><button type="button" class="btn outline" data-pc-cancel>Cancelar</button><button type="submit" class="btn yellow">Guardar</button></div></form>`:'';
  return `<div class="pc-head"><div><h2>Agenda de proveedores</h2><p class="muted">Datos comerciales y condiciones para comprar.</p></div><button class="btn yellow" data-pc-add>+ Nuevo proveedor</button></div>${editor}<div class="supplier-grid">${db.suppliers.map(s=>`<article class="supplier-card"><div><span class="badge ${s.active?'ok':'unknown'}">${s.active?'Activo':'Inactivo'}</span><h2>${esc(s.name)}</h2><p>${esc(s.contact||'Sin contacto cargado')}</p></div><div class="pc-vendor-info"><span>WhatsApp: ${esc(s.whatsapp||'—')}</span><span>Email: ${esc(s.email||'—')}</span><span>Plazo: ${s.lead_days==null?'—':s.lead_days+' días'}</span><span>Compra mínima: ${currency(s.min_order_cents)}</span><span>${db.offers.filter(o=>o.supplier_id===s.id).length} productos con precio</span><span>${esc(s.terms||'Sin condiciones cargadas')}</span></div><div class="pc-actions">${safeUrl(s.website)?`<a class="btn outline" target="_blank" rel="noopener noreferrer" href="${safeUrl(s.website)}">Visitar web</a>`:''}<button class="btn" data-pc-edit="${esc(s.id)}">Editar</button></div></article>`).join('')||'<div class="empty">Todavía no hay proveedores. Agregá el primero.</div>'}</div>`;
}
function vendorOptions(){return db.suppliers.filter(s=>s.active).map(s=>`<option value="${esc(s.id)}" ${s.id===vendorId?'selected':''}>${esc(s.name)}</option>`).join('');}
function prices(){
  return `<div class="pc-price-layout"><section class="panel pc-panel"><h2>Cargar lista de precios</h2><p class="muted">CSV o XLSX: encabezados ID ALEGON, código, marca, precio y código proveedor (opcional). Si no hay ID, se exige marca + código exactos y únicos. El precio debe ser costo de compra en ARS por unidad.</p><label class="pc-field">Proveedor<select id="pcVendor"><option value="">Seleccionar proveedor</option>${vendorOptions()}</select></label><label class="pc-field">Archivo<input type="file" id="pcPriceFile" accept=".csv,.xlsx"></label><div class="pc-form">${field('unused','Vigencia',daysLater(7),'date','id="pcValid"')}
<label class="pc-field">Disponibilidad<select id="pcAvailability"><option value="no">Pendiente de confirmar</option><option value="yes">Confirmada para toda la lista</option></select></label></div><button class="btn" data-pc-preview>Revisar coincidencias</button>${preview.length||rejected.length?`<div class="notice"><b>${preview.length} coincidencias · ${rejected.length} filas rechazadas</b><p>${rejected.length?'Corregí el archivo antes de guardar.':'Revisá la muestra y guardá los costos.'}</p>${rejected.slice(0,30).map(s=>`<div>${esc(s)}</div>`).join('')}${preview.slice(0,10).map(o=>`<div>${esc(o.sku)} · ${esc(o.name)} · ${currency(o.purchaseCents)}</div>`).join('')}</div><button class="btn yellow" data-pc-import ${rejected.length?'disabled':''}>Guardar lista</button>`:''}</section>
  <form id="pcOfferForm" class="panel pc-panel"><h2>Cargar costo individual</h2><label class="pc-field">Proveedor<select name="supplierId" required><option value="">Seleccionar</option>${vendorOptions()}</select></label><label class="pc-field">Producto (ID exacto)<select name="sku" required><option value="">Seleccionar producto</option>${stock.items.map(i=>`<option value="${esc(i.sku)}">${esc(i.sku)} · ${esc(i.brand)} · ${esc(i.name)}</option>`).join('')}</select></label>${field('supplierCode','Código propio del proveedor')}${field('price','Costo en ARS por unidad','','number','required min="0.01" step="0.01"')}${field('validUntil','Válido hasta',daysLater(7),'date','required')}<label><input type="checkbox" name="available"> Disponibilidad confirmada</label><div class="pc-actions"><button type="submit" class="btn yellow">Guardar costo</button></div></form></div>
  <section class="panel"><h2>Últimos precios registrados</h2><div class="table-wrap"><table><thead><tr><th>Artículo</th><th>Proveedor</th><th>Costo</th><th>Válido hasta</th><th>Disponibilidad</th></tr></thead><tbody>${[...db.offers].sort((a,b)=>b.updated_at-a.updated_at).slice(0,100).map(o=>`<tr><td>${esc(o.sku)} · ${esc(stock.items.find(i=>i.sku===o.sku)?.name||'Fuera del stock importado')}</td><td>${esc(db.suppliers.find(s=>s.id===o.supplier_id)?.name)}</td><td>${currency(o.purchase_cents)}</td><td>${esc(o.valid_until)}</td><td>${o.valid_until<today()?'Vencido':o.available?'Confirmada':'Sin confirmar'}</td></tr>`).join('')||'<tr><td colspan="5">Sin listas cargadas.</td></tr>'}</tbody></table></div></section>`;
}
function csv(text){
  const lines=[];let row=[],cell='',quote=false;const first=text.split(/\r?\n/)[0]||'',delimiter=(first.match(/;/g)||[]).length>(first.match(/,/g)||[]).length?';':',';
  for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quote&&text[i+1]==='"'){cell+='"';i++;}else quote=!quote;}else if(!quote&&c===delimiter){row.push(cell);cell='';}else if(!quote&&(c==='\n'||c==='\r')){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);lines.push(row);row=[];cell='';}else cell+=c;}
  if(quote)throw Error('CSV con comillas sin cerrar.');row.push(cell);lines.push(row);return lines;
}
export async function parsePrices(file,items,validUntil,available){
  if(file.size>10_000_000)throw Error('El archivo supera 10 MB.');
  let lines;
  if(file.name.toLowerCase().endsWith('.csv'))lines=csv((await file.text()).replace(/^\uFEFF/,''));
  else if(file.name.toLowerCase().endsWith('.xlsx')){if(!globalThis.ExcelJS)throw Error('Lector de Excel no disponible.');const w=new ExcelJS.Workbook();await w.xlsx.load(await file.arrayBuffer());lines=[];w.worksheets[0].eachRow((r,n)=>lines[n-1]=r.values.slice(1).map(c=>c?.result??c?.text??c??''));}
  else throw Error('Formato no admitido.');
  const norm=v=>String(v??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().replace(/[_-]/g,' ');
  const header=lines[0]?.map(norm)||[],find=(...x)=>header.findIndex(h=>x.includes(h));
  const idx={id:find('id alegon','id'),code:find('codigo','codigo producto'),brand:find('marca'),price:find('precio','costo','precio compra','costo unitario'),supplierCode:find('codigo proveedor')};
  if(idx.price<0||(idx.id<0&&(idx.code<0||idx.brand<0)))throw Error('Faltan encabezados: precio y ID ALEGON o código y marca.');
  const valid=[],invalid=[],seen=new Set();
  for(let i=1;i<lines.length;i++){const r=lines[i];if(!r?.some(v=>String(v??'').trim()))continue;try{const get=k=>idx[k]<0?'':r[idx[k]],item=matchCatalog(items,{id:get('id'),code:get('code'),brand:get('brand')});if(!item)throw Error('Sin coincidencia única');if(seen.has(item.sku))throw Error('ID duplicado en la lista');seen.add(item.sku);valid.push({sku:item.sku,name:item.name,supplierCode:String(get('supplierCode')??''),purchaseCents:priceCents(get('price')),validUntil,available});}catch(err){invalid.push('Fila '+(i+1)+': '+err.message);}}
  return {valid,invalid};
}
