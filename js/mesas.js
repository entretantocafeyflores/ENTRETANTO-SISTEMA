import { db } from "./db.js";
import { imprimirTicket } from "./impresion.js";
import { MEDIOS_PAGO, MEDIO_CON_DESCUENTO } from "./medios.js";

const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const plata = (n) => "$ " + Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 });
const MEDIOS = MEDIOS_PAGO;
const DESC_EFECTIVO = 10; // % de descuento en efectivo: tiene que coincidir con el del script SQL (0.10)
const descuentoDe = (total, medio) => (medio === MEDIO_CON_DESCUENTO ? Math.round(total * DESC_EFECTIVO) / 100 : 0);

// Un color suave para cada categoría (siempre el mismo según su lugar en la lista)
const PALETA = ["#E3B7B0", "#B8C4A8", "#ADB8BC", "#D9B382", "#C6B7D3", "#E8C9A0", "#A9C5C0", "#D8A7A7"];
const tinte = (hex, k = 0.55) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${[n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * k)).join(",")})`;
};

let mesas = [], cats = [], prods = [], abiertas = {}, items = [];
let mesa = null, comandaId = null, catSel = "", iniciado = false;
let moviendo = false, mov = {};

function partesTxt(total, n) {
  if (n < 2) return "";
  const base = Math.floor((total * 100) / n) / 100;
  const ultima = Math.round((total - base * (n - 1)) * 100) / 100;
  return ultima === base ? `${n} partes de ${plata(base)}` : `${n - 1} partes de ${plata(base)} y 1 de ${plata(ultima)}`;
}

function actualizarCobro() {
  if (!mesa || !abiertas[mesa.id]) return;
  const total = abiertas[mesa.id].total, d = descuentoDe(total, $("#medio").value);
  $("#descInfo").hidden = !d;
  $("#descInfo").textContent = d ? `Efectivo ${DESC_EFECTIVO}%: descuento (− ${plata(d)}). Total a cobrar: ${plata(total - d)}` : "";
  $("#partesInfo").textContent = partesTxt(total - d, Number($("#partes").value) || 1);
}

function aviso(texto) {
  const el = $("#aviso");
  el.textContent = texto;
  el.classList.add("ver");
  setTimeout(() => el.classList.remove("ver"), 2500);
}

function panel(cual) {
  $("#comandaVacio").hidden = cual !== "vacio";
  $("#comandaEdit").hidden = cual !== "edit";
  $("#ticket").hidden = cual !== "ticket";
}

async function cargar() {
  let [m, c, p, a] = await Promise.all([
    db.from("mesas").select("*").eq("activa", true).order("id"),
    db.from("categorias").select("*").order("orden").order("nombre"),
    db.from("productos").select("*").eq("activo", true).order("nombre"),
    db.from("comandas").select("id, mesa_id, cliente, comanda_items(precio_unitario, cantidad)").eq("estado", "abierta"),
  ]);
  // Si todavía no se corrió el script de nombres de mesa, sigue andando sin nombres.
  if (a.error && /cliente/i.test(a.error.message)) a = await db.from("comandas").select("id, mesa_id, comanda_items(precio_unitario, cantidad)").eq("estado", "abierta");
  const fallos = [["mesas", m], ["categorías", c], ["productos", p], ["comandas", a]].filter(([, r]) => r.error);
  $("#mesasError").textContent = fallos.map(([n, r]) => `No se pudo leer ${n}: ${r.error.message}`).join(" · ");
  if (m.error) { $("#mesasGrid").innerHTML = ""; return; }
  mesas = m.data; cats = c.data || []; prods = p.data || [];
  abiertas = {};
  (a.data || []).forEach((x) => {
    abiertas[x.mesa_id] = { id: x.id, cliente: x.cliente || null, total: x.comanda_items.reduce((s, i) => s + Number(i.precio_unitario) * Number(i.cantidad), 0) };
  });
  dibujarMesas();
}

function dibujarMesas() {
  $("#mesasGrid").innerHTML = mesas.map((m) => {
    const ab = abiertas[m.id];
    const nom = ab && ab.cliente ? `${esc(ab.cliente)}<small>${esc(m.nombre)} · ${plata(ab.total)}</small>` : `${esc(m.nombre)}<small>${ab ? plata(ab.total) : "Libre"}</small>`;
    return `<button class="mesa ${ab ? "ocupada" : ""} ${mesa && mesa.id === m.id ? "sel" : ""}" data-mesa="${m.id}">${nom}</button>`;
  }).join("") || '<p class="vacio">Todavía no hay mesas cargadas.</p>';
}

async function abrirMesa(id) {
  mesa = mesas.find((m) => String(m.id) === String(id));
  let nueva = false;
  if (abiertas[id]) comandaId = abiertas[id].id;
  else {
    nueva = true;
    const { data, error } = await db.from("comandas").insert({ mesa_id: id }).select("id").single();
    if (error) return aviso("No se pudo abrir la mesa.");
    comandaId = data.id;
  }
  catSel = cats.length ? String(cats[0].id) : ""; // arranca en la primera categoría (la de arriba de todo)
  moviendo = false; mov = {};
  $("#comensales").value = ""; $("#partes").value = 1;
  $("#cliente").value = (abiertas[id] && abiertas[id].cliente) || "";
  await cargarItems();
  panel("edit");
  dibujarMesas();
  if (window.innerWidth < 1100) $("#comanda").scrollIntoView({ behavior: "smooth", block: "start" }); // en pantalla grande ya se ve todo junto
  if (nueva) $("#cliente").focus({ preventScroll: true }); // mesa nueva: queda lista para escribir el nombre
}

async function cargarItems() {
  const { data, error } = await db.from("comanda_items").select("*").eq("comanda_id", comandaId).order("creado_at");
  if (error) return aviso("No se pudo cargar la comanda.");
  items = data.map((i) => ({ ...i, cantidad: Number(i.cantidad), precio_unitario: Number(i.precio_unitario) }));
  abiertas[mesa.id] = { ...(abiertas[mesa.id] || {}), id: comandaId, total: items.reduce((s, i) => s + i.precio_unitario * i.cantidad, 0) };
  dibujarComanda();
  dibujarMesas();
}

function colorDe(catId) {
  const i = cats.findIndex((c) => String(c.id) === String(catId));
  if (i < 0) return "";
  const h = PALETA[i % PALETA.length];
  return `--c:${h};--ct:${tinte(h)};`;
}

function dibujarComanda() {
  const total = abiertas[mesa.id].total;
  $("#comandaTitulo").textContent = abiertas[mesa.id].cliente ? `${mesa.nombre} · ${abiertas[mesa.id].cliente}` : mesa.nombre;
  $("#chips").innerHTML = [...cats, { id: "", nombre: "Todo" }].map((c) =>
    `<button class="cat${c.id === "" ? " cat-todo" : ""}${String(c.id) === catSel ? " activa" : ""}" data-cat="${c.id}" style="${colorDe(c.id)}">${esc(c.nombre)}</button>`).join("");
  $("#prods").innerHTML = prods.filter((p) => !catSel || String(p.categoria_id) === catSel).map((p) =>
    `<button class="prod" data-prod="${p.id}" style="${colorDe(p.categoria_id)}">${esc(p.nombre)}<small>${plata(p.precio)}</small></button>`).join("");
  $("#items").innerHTML = items.length
    ? items.map((i) => `<div class="item"><div>${esc(i.nombre)}<small>${plata(i.precio_unitario)} c/u</small></div>
        <div class="cant"><button data-menos="${i.id}" aria-label="Quitar uno">−</button><b>${i.cantidad}</b><button data-mas="${i.id}" aria-label="Sumar uno">+</button></div></div>`).join("")
    : '<p class="vacio">Tocá un producto para sumarlo a la mesa.</p>';
  $("#total").textContent = plata(total);
  actualizarCobro();
  $("#items").hidden = moviendo;
  $("#pasar").hidden = !items.length || moviendo;
  $("#moverBox").hidden = !moviendo;
  $("#cerrarBox").hidden = !items.length || moviendo;
  $("#liberar").hidden = !!items.length;
  if (moviendo) dibujarMover();
}

function dibujarMover() {
  $("#moverItems").innerHTML = items.map((i) => `<div class="item"><div>${esc(i.nombre)}<small>De ${i.cantidad} en la mesa</small></div>
    <div class="cant"><button data-mmenos="${i.id}" aria-label="Pasar uno menos">−</button><b>${mov[i.id] || 0}</b><button data-mmas="${i.id}" aria-label="Pasar uno más">+</button></div></div>`).join("");
  $("#destino").innerHTML = mesas.filter((m) => m.id !== mesa.id)
    .map((m) => `<option value="${m.id}">${esc(m.nombre)}${abiertas[m.id] && abiertas[m.id].cliente ? " – " + esc(abiertas[m.id].cliente) : ""}${abiertas[m.id] ? " (ocupada)" : ""}</option>`).join("");
}

function ajustarMover(id, delta) {
  const it = items.find((i) => String(i.id) === String(id));
  mov[id] = Math.max(0, Math.min(it.cantidad, (mov[id] || 0) + delta));
  dibujarMover();
}

async function confirmarMover() {
  const lista = Object.entries(mov).filter(([, n]) => n > 0).map(([id, cantidad]) => ({ id, cantidad }));
  if (!lista.length) return aviso("Elegí qué productos pasar.");
  const destId = $("#destino").value;
  const { error } = await db.rpc("mover_items", { p_origen: comandaId, p_mesa_destino: Number(destId), p_items: lista });
  if (error) return aviso("No se pudieron pasar los productos.");
  const nombre = mesas.find((m) => String(m.id) === destId).nombre;
  await cargar();
  await abrirMesa(destId);
  aviso("Productos pasados a " + nombre);
}

async function sumar(prodId) {
  const p = prods.find((x) => String(x.id) === prodId);
  const ex = items.find((i) => String(i.producto_id) === prodId);
  const r = ex
    ? await db.from("comanda_items").update({ cantidad: ex.cantidad + 1 }).eq("id", ex.id)
    : await db.from("comanda_items").insert({ comanda_id: comandaId, producto_id: prodId, nombre: p.nombre, precio_unitario: p.precio });
  if (r.error) return aviso("No se pudo agregar.");
  cargarItems();
}

async function cambiar(id, delta) {
  const it = items.find((i) => String(i.id) === String(id));
  const r = it.cantidad + delta < 1
    ? await db.from("comanda_items").delete().eq("id", id)
    : await db.from("comanda_items").update({ cantidad: it.cantidad + delta }).eq("id", id);
  if (r.error) return aviso("No se pudo modificar.");
  cargarItems();
}

async function cerrar() {
  const comensales = parseInt($("#comensales").value, 10);
  if (!(comensales >= 1)) return aviso("Indicá cuántos comensales había.");
  const { data, error } = await db.rpc("cerrar_comanda_con_descuento", { p_id: comandaId, p_medio: $("#medio").value, p_comensales: comensales });
  if (error || !data) return aviso(error && error.code === "PGRST202" ? "Falta ejecutar el script del descuento en Supabase." : "No se pudo cerrar la mesa.");
  delete abiertas[mesa.id];
  dibujarMesas();
  verTicket(data, Math.max(1, parseInt($("#partes").value, 10) || 1));
}

function verTicket(c, partes) {
  const desc = Number(c.descuento || 0), bruto = Number(c.total) + desc;
  const fecha = new Date(c.cerrada_at).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });
  const cuerpo = `
    <img class="logo" src="img/logo-ticket.png" alt="Entretanto Café y Flores">
    <p class="t-num">Ticket N° ${String(c.numero_ticket).padStart(6, "0")}</p>
    <p class="t-centro">${fecha} · ${esc(mesa.nombre)}${c.cliente ? " · " + esc(c.cliente) : ""}</p>
    <div class="t-lineas">${items.map((i) => `<div><span>${i.cantidad} × ${esc(i.nombre)}</span><span>${plata(i.precio_unitario * i.cantidad)}</span></div>`).join("")}</div>
    ${desc > 0 ? `<div class="t-lineas"><div><span>Subtotal</span><span>${plata(bruto)}</span></div><div><span>Descuento efectivo ${Math.round((desc / bruto) * 100)}%</span><span>− ${plata(desc)}</span></div></div>` : ""}
    <div class="t-total"><span>Total</span><span>${plata(c.total)}</span></div>
    ${partes > 1 ? `<p class="t-centro">Dividido en ${partesTxt(c.total, partes)}</p>` : ""}
    <p class="t-centro">${c.comensales} ${c.comensales === 1 ? "comensal" : "comensales"} · Pago: ${esc(c.medio_pago)}</p>
    <p class="t-legal">Documento no válido como factura</p>
  `;
  $("#ticket").innerHTML = `${cuerpo}
    <div class="fila no-print">
      <button class="principal" id="imprimir">Imprimir ticket</button>
      <button id="pagoCambiar">Cambiar forma de pago</button>
      <button class="link" id="volver">Volver a las mesas</button>
    </div>
    <div id="pagoBox" class="cierre no-print" hidden>
      <label>Nueva forma de pago <select id="pagoNuevo">${MEDIOS.map((m) => `<option${m === c.medio_pago ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      <p class="nota" style="margin-top:0">Si pasa a «Efectivo ${DESC_EFECTIVO}%» se aplica el descuento; si sale de ahí, se quita. Queda anotado quién hizo el cambio. Solo se puede hasta que se cierre la caja del turno.</p>
      <div class="fila"><button class="principal" id="pagoOk">Guardar cambio</button><button class="link" id="pagoNo">Cancelar</button></div>
    </div>`;
  ultimoTicket = { c, partes };
  panel("ticket");
}

let ultimoTicket = null;

async function cambiarPago() {
  if (!ultimoTicket) return;
  const nuevo = $("#pagoNuevo").value;
  if (nuevo === ultimoTicket.c.medio_pago) { $("#pagoBox").hidden = true; $("#pagoCambiar").hidden = false; return; }
  const { data, error } = await db.rpc("cambiar_medio_pago", { p_id: ultimoTicket.c.id, p_medio: nuevo });
  if (error || !data) return aviso(error && error.code === "PGRST202" ? "Falta ejecutar el script de cambio de pago en Supabase." : (error && error.message) || "No se pudo cambiar la forma de pago.", 5000);
  aviso("Forma de pago cambiada a " + nuevo);
  verTicket({ ...ultimoTicket.c, ...data }, ultimoTicket.partes);
}

async function guardarNombre() {
  if (!mesa || !comandaId) return;
  const nombre = $("#cliente").value.trim().slice(0, 40);
  const { error } = await db.rpc("nombrar_comanda", { p_id: comandaId, p_cliente: nombre });
  if (error) return aviso(error.code === "PGRST202" ? "Falta ejecutar el script de nombres de mesa en Supabase." : "No se pudo guardar el nombre.");
  abiertas[mesa.id].cliente = nombre || null;
  dibujarMesas();
  dibujarComanda();
}

export function initMesas() {
  $("#medio").innerHTML = MEDIOS.map((m) => `<option>${m}</option>`).join("");
  cargar();
  if (iniciado) return;
  iniciado = true;

  $("#mesasGrid").addEventListener("click", (e) => {
    const b = e.target.closest("[data-mesa]");
    if (b) abrirMesa(b.dataset.mesa);
  });

  $("#cliente").addEventListener("change", guardarNombre);
  $("#cliente").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });
  $("#partes").addEventListener("input", actualizarCobro);
  $("#medio").addEventListener("change", actualizarCobro);

  $("#comanda").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.cat !== undefined) { catSel = b.dataset.cat; dibujarComanda(); }
    else if (b.dataset.prod) sumar(b.dataset.prod);
    else if (b.dataset.mas) cambiar(b.dataset.mas, 1);
    else if (b.dataset.menos) cambiar(b.dataset.menos, -1);
    else if (b.dataset.mmas) ajustarMover(b.dataset.mmas, 1);
    else if (b.dataset.mmenos) ajustarMover(b.dataset.mmenos, -1);
    else if (b.id === "pasar") { moviendo = true; mov = {}; dibujarComanda(); }
    else if (b.id === "moverNo") { moviendo = false; mov = {}; dibujarComanda(); }
    else if (b.id === "moverOk") confirmarMover();
    else if (b.id === "cerrar") cerrar();
    else if (b.id === "imprimir") imprimirTicket();
    else if (b.id === "pagoCambiar") { $("#pagoBox").hidden = false; b.hidden = true; }
    else if (b.id === "pagoNo") { $("#pagoBox").hidden = true; $("#pagoCambiar").hidden = false; }
    else if (b.id === "pagoOk") cambiarPago();
    else if (b.id === "volver") { mesa = null; panel("vacio"); cargar(); }
    else if (b.id === "liberar") {
      const { error } = await db.from("comandas").delete().eq("id", comandaId);
      if (error) return aviso("No se pudo liberar la mesa.");
      delete abiertas[mesa.id]; mesa = null; panel("vacio"); dibujarMesas();
    }
  });
}
