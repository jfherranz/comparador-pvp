import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Badge, Btn, Card, Empty, Field, H, Row, Select, Sub, s as ui } from '../components/ui';
import { useApp } from '../store/AppContext';
import { clp, efectivo, hoy, porKg, uid } from '../logic/calc';
import { aviso, reducirImagen } from '../logic/util';
import {
  AnalisisMensual, ArchivoCarpeta, buscarImagen, elegirCarpeta, imagenReducida, leerAnalisis,
} from '../logic/importar';
import { C } from '../theme';
import * as R from '../store/remoto';
import { loadFoto } from '../store/storage';
import { VisorFoto } from '../components/VisorFoto';

type Fila = {
  key: string; producto: string; marca: string; formato: string; normal: string; oferta: string; obs: string;
  confianza?: 'alta' | 'media' | 'baja';
  /** Marca tal como la leyó el análisis cuando no calza con la lista de marcas. */
  marcaLeida?: string;
  /** Solo en lecturas de terreno: false hasta que el editor da el visto bueno. */
  ok?: boolean;
};
type Item = {
  key: string; dataUri: string | null; archivo: string; cadena: string; fecha: string; filas: Fila[];
  nota?: string; origen: 'analisis' | 'manual' | 'terreno';
  /** Ruta en la nube de la foto de terreno (para cerrarla al guardar o descartar). */
  ruta?: string;
};
const porAprobar = (it: Item) => it.filas.filter((f) => f.ok === false).length;

// ---- Orden por tipo de producto (Arroz, Porotos, Lentejas…) según el orden de la lista de productos ----
const tipoDe = (prod: string) => sinTilde(prod.split(' ')[0] ?? '').replace(/s$/, '');
const NOMBRE_TIPO: Record<string, string> = {
  arroz: 'Arroz', poroto: 'Porotos', lenteja: 'Lentejas', garbanzo: 'Garbanzos', arveja: 'Arvejas', avena: 'Avena', maiz: 'Maíz', quinoa: 'Quinoa',
};
/** [posición del tipo, posición del producto] del producto "más arriba" de la foto; fotos sin producto reconocido van al final. */
function claveTipo(it: Item, productos: string[]): [number, number] {
  const tipos: string[] = [];
  for (const p of productos) { const t = tipoDe(p); if (!tipos.includes(t)) tipos.push(t); }
  const ks = it.filas.filter((f) => f.producto).map((f): [number, number] => [tipos.indexOf(tipoDe(f.producto)), productos.indexOf(f.producto)]);
  if (!ks.length) return [999, 9999];
  return ks.sort((a, b) => a[0] - b[0] || a[1] - b[1])[0];
}
function ordenarPorTipo(xs: Item[], productos: string[]): Item[] {
  return [...xs].sort((a, b) => {
    const ka = claveTipo(a, productos), kb = claveTipo(b, productos);
    return ka[0] - kb[0] || ka[1] - kb[1] || a.fecha.localeCompare(b.fecha);
  });
}
function nombreTipo(it: Item, productos: string[]): string {
  const [t] = claveTipo(it, productos);
  if (t === 999) return 'Sin producto reconocido';
  const prod = it.filas.map((f) => f.producto).filter(Boolean).sort((a, b) => productos.indexOf(a) - productos.indexOf(b))[0];
  const k = tipoDe(prod);
  return NOMBRE_TIPO[k] ?? prod.split(' ')[0];
}

const num = (s: string) => {
  const n = Number(s.replace(/[.$\s]/g, '').replace(',', '.'));
  return s.trim() && !isNaN(n) && n > 0 ? n : null;
};
const filaVacia = (): Fila => ({ key: uid(), producto: '', marca: '', formato: '1000', normal: '', oferta: '', obs: '' });
const sinTilde = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
/** Ajusta un nombre leído al maestro (ignora mayúsculas y tildes); si no calza, queda vacío para elegirlo. */
const alMaestro = (v: string, lista: string[]) => lista.find((x) => sinTilde(x) === sinTilde(v ?? '')) ?? '';

function errorFila(f: Fila, prods: string[], marcas: string[]): string | null {
  if (!prods.includes(f.producto)) return 'Elige un producto';
  if (!marcas.includes(f.marca)) return 'Elige una marca';
  if (!num(f.formato)) return 'Falta formato';
  if (!num(f.normal) && !num(f.oferta)) return 'Falta precio';
  return null;
}
function errorItem(it: Item, cadenas: string[]): string | null {
  if (!it.dataUri) return 'No se encontró la imagen en la carpeta';
  if (!cadenas.includes(it.cadena)) return 'Elige la cadena';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(it.fecha)) return 'Fecha inválida (AAAA-MM-DD)';
  return null;
}

export default function Cargar() {
  const { rol, maestros, fotos, precios, guardarCarga, addMaestro } = useApp();
  const [items, setItems] = useState<Item[]>([]);
  const [archivos, setArchivos] = useState<ArchivoCarpeta[] | null>(null);
  const [analisis, setAnalisis] = useState<{ nombre: string; data: AnalisisMensual }[]>([]);
  const [elegido, setElegido] = useState('');
  const [info, setInfo] = useState<string>('');
  const [cargando, setCargando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [cadenaManual, setCadenaManual] = useState(maestros.cadenas[0]);
  const [fechaManual, setFechaManual] = useState(hoy());
  const [visor, setVisor] = useState<Item | null>(null);
  const [visorPrevio, setVisorPrevio] = useState<{ uri: string; titulo: string } | null>(null);
  const [progreso, setProgreso] = useState<{ hechas: number; total: number; actual: string } | null>(null);
  const [resumen, setResumen] = useState<Resumen | null>(null);

  const upd = (key: string, patch: Partial<Item>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const updFila = (ik: string, fk: string, patch: Partial<Fila>) =>
    setItems((xs) => xs.map((x) => (x.key === ik ? { ...x, filas: x.filas.map((f) => (f.key === fk ? { ...f, ...patch } : f)) } : x)));

  // ---- Importar análisis mensual ----
  const cargarAnalisis = async (arch: ArchivoCarpeta[], a: { nombre: string; data: AnalisisMensual }) => {
    setCargando(true);
    const yaImportadas = new Set(fotos.map((f) => f.nombre));
    const nuevos: Item[] = [];
    let saltadas = 0, sinImagen = 0;
    for (const f of a.data.fotos) {
      if (yaImportadas.has(f.archivo)) { saltadas++; continue; }
      const file = buscarImagen(arch, f.archivo);
      let dataUri: string | null = null;
      if (file && !/\.heic$/i.test(file.name)) dataUri = await imagenReducida(file);
      if (!dataUri) sinImagen++;
      nuevos.push({
        key: uid(), dataUri, archivo: f.archivo, origen: 'analisis', nota: f.nota,
        cadena: alMaestro(f.cadena, maestros.cadenas) || f.cadena,
        fecha: f.fecha,
        filas: f.precios.map((p) => ({
          key: uid(),
          producto: alMaestro(p.producto, maestros.productos),
          marca: alMaestro(p.marca, maestros.marcas),
          marcaLeida: p.marca && !alMaestro(p.marca, maestros.marcas) ? p.marca : undefined,
          formato: p.formato ? String(p.formato) : '',
          normal: p.pvpNormal ? String(p.pvpNormal) : '',
          oferta: p.pvpOferta ? String(p.pvpOferta) : '',
          obs: p.obs ?? '',
          confianza: p.confianza,
        })),
      });
    }
    setItems((xs) => [...xs.filter((x) => x.origen === 'manual'), ...ordenarPorTipo(nuevos, maestros.productos)]);
    setInfo(
      `${a.nombre}: ${a.data.fotos.length} fotos analizadas · ${nuevos.length} por revisar` +
      (saltadas ? ` · ${saltadas} ya importadas antes` : '') + (sinImagen ? ` · ${sinImagen} sin imagen encontrada` : ''),
    );
    setCargando(false);
  };

  const procesarCarpeta = async (arch: ArchivoCarpeta[]) => {
    if (!arch.length) return;
    setCargando(true);
    const lista = await leerAnalisis(arch);
    setArchivos(arch);
    setAnalisis(lista);
    if (!lista.length) {
      setCargando(false);
      setInfo('');
      aviso('Sin análisis', 'No encontré archivos analisis_*.json en Fotos\\_analisis. ¿Elegiste la carpeta Fotos? ¿Ya corrió la tarea mensual?');
      return;
    }
    setElegido(lista[0].nombre);
    await cargarAnalisis(arch, lista[0]);
  };

  // Gancho de prueba en desarrollo (navegador): window.__cargarCarpeta([{ ruta, file }])
  const ref = useRef(procesarCarpeta);
  ref.current = procesarCarpeta;
  useEffect(() => {
    if (Platform.OS === 'web' && __DEV__) (window as any).__cargarCarpeta = (a: ArchivoCarpeta[]) => ref.current(a);
  }, []);

  // ---- Lecturas nocturnas de las fotos de terreno ----
  const [lecturas, setLecturas] = useState<number | null>(null);
  const cargarLecturas = async () => {
    try {
      const ls = await R.listarLecturasTerreno();
      setLecturas(ls.length);
      const nuevos: Item[] = [];
      for (const l of ls) {
        nuevos.push({
          key: uid(), dataUri: await R.imagenTerreno(l.ruta), archivo: l.ruta, ruta: l.ruta, origen: 'terreno',
          nota: l.nota ?? undefined, cadena: alMaestro(l.cadena, maestros.cadenas) || l.cadena, fecha: String(l.fecha).slice(0, 10),
          filas: l.precios.map((p) => ({
            key: uid(),
            producto: alMaestro(p.producto, maestros.productos),
            marca: alMaestro(p.marca, maestros.marcas),
            marcaLeida: p.marca && !alMaestro(p.marca, maestros.marcas) ? p.marca : undefined,
            formato: p.formato ? String(p.formato) : '',
            normal: p.pvpNormal ? String(p.pvpNormal) : '',
            oferta: p.pvpOferta ? String(p.pvpOferta) : '',
            obs: p.obs ?? '',
            confianza: p.confianza,
            ok: false,
          })),
        });
      }
      setItems((xs) => [...ordenarPorTipo(nuevos, maestros.productos), ...xs.filter((x) => x.origen !== 'terreno')]);
    } catch (e: any) {
      aviso('No pude leer las lecturas de terreno', e?.message ?? String(e));
    }
  };
  useEffect(() => { if (R.REMOTO && rol === 'admin') cargarLecturas(); }, [rol]);

  const descartar = async (it: Item) => {
    if (it.origen === 'terreno' && it.ruta) {
      try { await R.cerrarLecturaTerreno(it.ruta); } catch (e: any) { aviso('No se pudo descartar', e?.message ?? String(e)); return; }
      setLecturas((n) => (n ? n - 1 : n));
    }
    setItems((xs) => xs.filter((x) => x.key !== it.key));
  };

  // ---- Marca nueva (solo editor: esta pantalla ya es solo para el editor) ----
  const [nuevaMarca, setNuevaMarca] = useState<{ fila: string; texto: string } | null>(null);
  /** Crea la marca (si no existe) y la asigna a la fila y a todas las filas sin marca que leyeron ese mismo nombre. */
  const agregarMarca = (nombre: string, filaKey: string) => {
    const n = nombre.trim().replace(/\s+/g, ' ');
    if (!n) return;
    const existente = maestros.marcas.find((m) => sinTilde(m) === sinTilde(n));
    const final = existente ?? n;
    if (!existente) addMaestro('marcas', final);
    setItems((xs) => xs.map((it) => ({
      ...it,
      filas: it.filas.map((f) =>
        f.key === filaKey || (!f.marca && f.marcaLeida && sinTilde(f.marcaLeida) === sinTilde(final)) ? { ...f, marca: final } : f),
    })));
    setNuevaMarca(null);
  };

  if (rol !== 'admin') return <Card><Empty text="Solo el editor puede cargar fotos." /></Card>;

  // ---- Fotos a mano ----
  const agregarManual = async (camara: boolean) => {
    if (camara) {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return;
    }
    const r = camara
      ? await ImagePicker.launchCameraAsync({ base64: true, quality: 0.7 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, base64: true, quality: 0.7 });
    if (r.canceled) return;
    const nuevos: Item[] = [];
    for (const a of r.assets) {
      let uri = a.base64 ? `data:${a.mimeType ?? 'image/jpeg'};base64,${a.base64}` : a.uri;
      uri = await reducirImagen(uri);
      nuevos.push({
        key: uid(), dataUri: uri, archivo: `manual/${a.fileName ?? uid()}`, origen: 'manual',
        cadena: cadenaManual, fecha: fechaManual, filas: [filaVacia()],
      });
    }
    setItems((xs) => [...xs, ...nuevos]);
  };

  // ---- Guardar ----
  const guardables = items.filter((i) => i.filas.length && !porAprobar(i) && !errorItem(i, maestros.cadenas));
  const sinAprobar = items.filter((i) => porAprobar(i)).length;

  // ---- Contradicciones: el mismo producto, marca y cadena en el mismo mes con otro precio ----
  // (los catálogos cambian una vez al mes y el precio es igual en todas las salas: una diferencia suele ser un fleje sin cambiar o un destacado olvidado)
  type Previo = { normal: number | null; oferta: number | null; fecha: string; fotoId: string | null; origen: 'guardado' | 'revision'; dataUri?: string | null };
  const contradicciones = (it: Item, f: Fila): Previo[] => {
    if (!f.producto || !f.marca) return [];
    const n = num(f.normal), o = num(f.oferta);
    if (n == null && o == null) return [];
    const per = it.fecha.slice(0, 7);
    const distinto = (pn: number | null, po: number | null) => pn !== n || po !== o;
    const out: Previo[] = [];
    for (const p of precios) {
      if (p.cadena === it.cadena && p.producto === f.producto && p.marca === f.marca && p.fecha.slice(0, 7) === per && distinto(p.pvpNormal, p.pvpOferta))
        out.push({ normal: p.pvpNormal, oferta: p.pvpOferta, fecha: p.fecha, fotoId: p.fotoId, origen: 'guardado' });
    }
    for (const ot of items) {
      if (ot.cadena !== it.cadena || ot.fecha.slice(0, 7) !== per) continue;
      for (const g of ot.filas) {
        if (g.key !== f.key && g.producto === f.producto && g.marca === f.marca && distinto(num(g.normal), num(g.oferta)))
          out.push({ normal: num(g.normal), oferta: num(g.oferta), fecha: ot.fecha, fotoId: null, origen: 'revision', dataUri: ot.dataUri });
      }
    }
    const vistos = new Set<string>(); // una línea por precio distinto
    return out.filter((x) => { const k = `${x.normal}|${x.oferta}|${x.origen}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
  };
  const conContradiccion = items.reduce((t, it) => t + it.filas.filter((f) => contradicciones(it, f).length).length, 0);
  const verPrevio = async (c: Previo) => {
    const uri = c.dataUri ?? (c.fotoId ? (R.REMOTO ? await R.urlFoto(c.fotoId) : await loadFoto(c.fotoId)) : undefined);
    if (uri) setVisorPrevio({ uri, titulo: `Foto anterior · ${c.fecha.split('-').reverse().join('-')}` });
  };
  const totalFilas = guardables.reduce((n, i) => n + i.filas.length, 0);
  const errores = guardables.flatMap((i) => i.filas.map((f) => errorFila(f, maestros.productos, maestros.marcas))).filter(Boolean).length;
  const bloqueados = items.filter((i) => i.filas.length && errorItem(i, maestros.cadenas)).length;

  const guardar = async () => {
    if (errores) { aviso('Revisa las filas', `Hay ${errores} filas incompletas (marcadas en rojo).`); return; }
    setGuardando(true);
    let fotosOk = 0, preciosOk = 0;
    let fallo: string | null = null;
    const guardadas = new Set<string>();
    const porCadena: Record<string, { fotos: number; precios: number }> = {};
    const total = guardables.length;
    for (const [i, it] of guardables.entries()) {
      setProgreso({ hechas: i, total, actual: `${it.cadena} · ${it.filas.length} ${it.filas.length === 1 ? 'precio' : 'precios'}` });
      try {
        await guardarCarga(
          { cadena: it.cadena, fecha: it.fecha, nombre: it.archivo },
          it.dataUri!,
          it.filas.map((f) => ({
            fecha: it.fecha, cadena: it.cadena, sala: 'General', producto: f.producto, marca: f.marca, formato: num(f.formato)!,
            pvpNormal: num(f.normal), pvpOferta: num(f.oferta), reponedor: it.origen === 'analisis' ? 'Tarea mensual' : it.origen === 'terreno' ? 'Foto terreno' : 'Foto app', obs: f.obs,
          })),
        );
      } catch (e: any) {
        fallo = `${it.archivo ?? 'Foto'}: ${e?.message ?? String(e)}`;
        break;
      }
      if (it.origen === 'terreno' && it.ruta) await R.cerrarLecturaTerreno(it.ruta).catch(() => {}); // ya quedó guardada como foto normal
      guardadas.add(it.key);
      fotosOk++; preciosOk += it.filas.length;
      const pc = (porCadena[it.cadena] ??= { fotos: 0, precios: 0 });
      pc.fotos++; pc.precios += it.filas.length;
    }
    setItems((xs) => xs.filter((i) => !guardadas.has(i.key)));
    setGuardando(false);
    setProgreso(null);
    setResumen({ fotos: fotosOk, precios: preciosOk, total, porCadena, fallo, pendientes: items.length - guardadas.size });
  };

  return (
    <View>
      <H>Cargar fotos</H>
      <Sub>
        Una tarea programada lee las fotos el día 15 de cada mes y deja los precios propuestos. Aquí los revisas, corriges y guardas;
        cada precio queda unido a su foto.
      </Sub>

      {R.REMOTO && <Terreno cadenas={maestros.cadenas} leidas={items.filter((i) => i.ruta).map((i) => i.ruta!)} />}

      <Card title="1. Análisis mensual de fotos">
        <Text style={{ color: C.muted, fontSize: 13, marginBottom: 10 }}>
          Deja las fotos en <Text style={{ fontWeight: '700', color: C.ink }}>Comparador PVP\Fotos\[Cadena]</Text>. El día 15 a las 06:00 Claude
          las analiza y guarda el resultado en Fotos\_analisis. Después elige aquí la carpeta <Text style={{ fontWeight: '700', color: C.ink }}>Fotos</Text>.
        </Text>
        {Platform.OS === 'web' ? (
          <Row style={{ alignItems: 'flex-end' }}>
            <Btn label={cargando ? 'Leyendo…' : 'Elegir carpeta Fotos'} disabled={cargando} onPress={async () => procesarCarpeta(await elegirCarpeta())} />
            {analisis.length > 1 && (
              <Select
                label="Análisis" value={elegido} options={analisis.map((a) => a.nombre)} style={{ minWidth: 240 }}
                onChange={(n) => { setElegido(n); const a = analisis.find((x) => x.nombre === n); if (a && archivos) cargarAnalisis(archivos, a); }}
              />
            )}
            {cargando && <ActivityIndicator color={C.brand} />}
          </Row>
        ) : (
          <Text style={{ color: C.muted }}>La importación del análisis se hace desde el navegador del computador.</Text>
        )}
        {info ? <Text style={{ marginTop: 10, fontWeight: '600', color: C.ink }}>{info}</Text> : null}
      </Card>

      <Card
        title="Agregar fotos a mano (opcional)"
        right={
          <Row>
            <Btn small kind="ghost" label="Elegir fotos" onPress={() => agregarManual(false)} />
            {Platform.OS !== 'web' && <Btn small kind="ghost" label="Tomar foto" onPress={() => agregarManual(true)} />}
          </Row>
        }
      >
        <Row style={{ alignItems: 'flex-end' }}>
          <Select label="Cadena" value={cadenaManual} options={maestros.cadenas} onChange={setCadenaManual} style={{ minWidth: 180 }} compact />
          <Field label="Fecha (AAAA-MM-DD)" value={fechaManual} onChangeText={setFechaManual} style={{ minWidth: 160 }} />
        </Row>
      </Card>

      <Card title={`2. Revisar (${items.length} fotos)`}>
        {!items.length && <Empty text="Aún no hay fotos por revisar." />}
        {items.map((it, idx) => {
          const eItem = errorItem(it, maestros.cadenas);
          const tipo = nombreTipo(it, maestros.productos);
          const nuevoTipo = idx === 0 || nombreTipo(items[idx - 1], maestros.productos) !== tipo;
          return (
            <View key={it.key} style={{ borderTopWidth: idx ? 1 : 0, borderColor: C.line, paddingVertical: 14 }}>
              {nuevoTipo && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10, marginTop: idx ? 6 : 0 }}>
                  <View style={{ backgroundColor: C.brand, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4 }}>
                    <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>{tipo}</Text>
                  </View>
                  <Text style={{ color: C.muted, fontSize: 12 }}>
                    {items.filter((x) => nombreTipo(x, maestros.productos) === tipo).length} fotos
                  </Text>
                </View>
              )}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                {it.dataUri ? (
                  <Pressable onPress={() => setVisor(it)}>
                    <Image source={{ uri: it.dataUri }} style={{ width: 220, height: 220, borderRadius: 10, backgroundColor: '#111' }} resizeMode="contain" />
                    <Text style={{ position: 'absolute', right: 8, bottom: 8, color: '#fff', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, fontSize: 12, fontWeight: '700' }}>🔍 Ampliar</Text>
                  </Pressable>
                ) : (
                  <View style={{ width: 220, height: 220, borderRadius: 10, backgroundColor: C.redSoft, alignItems: 'center', justifyContent: 'center', padding: 12 }}>
                    <Text style={{ color: C.red, textAlign: 'center' }}>Imagen no encontrada{'\n'}{it.archivo}</Text>
                  </View>
                )}
                <View style={{ flex: 1, minWidth: 240 }}>
                  <Row style={{ marginBottom: 6 }}>
                        <Badge text={`${it.filas.length} ${it.filas.length === 1 ? 'precio leído' : 'precios leídos'}`} tone={it.filas.length ? 'good' : 'neutral'} />
                        {porAprobar(it) ? <Badge text={`Falta tu ✓ en ${porAprobar(it)} ${porAprobar(it) === 1 ? 'fila' : 'filas'}`} tone="warn" /> : it.origen === 'terreno' && it.filas.length ? <Badge text="✓ Todo aprobado" tone="good" /> : null}
                  </Row>
                  <Row style={{ marginBottom: 8, justifyContent: 'space-between', alignItems: 'flex-end' }}>
                    <Row style={{ alignItems: 'flex-end' }}>
                      <Select label="Cadena" value={it.cadena} options={maestros.cadenas} onChange={(v) => upd(it.key, { cadena: v })} style={{ minWidth: 160 }} compact />
                      <Field label="Fecha" value={it.fecha} onChangeText={(v) => upd(it.key, { fecha: v })} style={{ width: 120 }} />
                    </Row>
                    <Row>
                      <Btn small kind="ghost" label="+ Fila" onPress={() => upd(it.key, { filas: [...it.filas, filaVacia()] })} />
                      <Btn small kind="danger" label="Descartar" onPress={() => descartar(it)} />
                    </Row>
                  </Row>
                  <Text style={{ color: C.muted, fontSize: 12, marginBottom: 6 }}>{it.archivo}</Text>
                  {it.nota ? <Text style={{ color: C.ink, fontSize: 12, marginBottom: 6, fontStyle: 'italic' }}>Nota del análisis: {it.nota}</Text> : null}
                  {eItem && <Text style={{ color: C.red, fontWeight: '700', marginBottom: 6 }}>{eItem}</Text>}
                  {!it.filas.length && <Text style={{ color: C.muted }}>El análisis no encontró flejes en esta foto. Agrega filas o descártala.</Text>}
                  {it.filas.map((f) => {
                    const err = errorFila(f, maestros.productos, maestros.marcas);
                    const prev = { pvpNormal: num(f.normal), pvpOferta: num(f.oferta), formato: num(f.formato) ?? 0 };
                    return (
                      <View key={f.key} style={{ borderColor: err ? C.red : f.ok ? C.brand : C.line, borderWidth: f.ok ? 2 : 1, borderRadius: 10, padding: 10, marginBottom: 8, backgroundColor: f.confianza === 'baja' ? '#FFF9EC' : '#fff' }}>
                        <Row style={{ alignItems: 'flex-end' }}>
                          <Select label="Producto" value={f.producto} options={maestros.productos} onChange={(v) => updFila(it.key, f.key, { producto: v })} style={{ minWidth: 230, flexGrow: 2 }} compact />
                          <Select label="Marca" value={f.marca} options={maestros.marcas} onChange={(v) => updFila(it.key, f.key, { marca: v })} style={{ minWidth: 140, flexGrow: 1 }} compact />
                          <Field label="Gramos" value={f.formato} onChangeText={(v) => updFila(it.key, f.key, { formato: v })} numeric style={{ width: 80 }} />
                          <Field label="PVP normal" value={f.normal} onChangeText={(v) => updFila(it.key, f.key, { normal: v })} numeric style={{ width: 95 }} />
                          <Field label="Oferta / mayor" value={f.oferta} onChangeText={(v) => updFila(it.key, f.key, { oferta: v })} numeric style={{ width: 105 }} />
                        </Row>
                        {nuevaMarca?.fila === f.key ? (
                          <Row style={{ marginTop: 6, alignItems: 'center' }}>
                            <TextInput
                              autoFocus value={nuevaMarca.texto} placeholder="Nombre de la marca nueva"
                              onChangeText={(v) => setNuevaMarca({ fila: f.key, texto: v })}
                              onSubmitEditing={() => agregarMarca(nuevaMarca.texto, f.key)}
                              style={[ui.input, { flexGrow: 1, minWidth: 180, marginBottom: 0 }]}
                            />
                            <Btn small label="Agregar" disabled={!nuevaMarca.texto.trim()} onPress={() => agregarMarca(nuevaMarca.texto, f.key)} />
                            <Btn small kind="ghost" label="Cancelar" onPress={() => setNuevaMarca(null)} />
                          </Row>
                        ) : !f.marca ? (
                          <Row style={{ marginTop: 6, alignItems: 'center' }}>
                            {f.marcaLeida ? (
                              <>
                                <Text style={{ fontSize: 13, color: C.ink, flexShrink: 1 }}>La foto dice «{f.marcaLeida}», que no está en tus marcas.</Text>
                                <Btn small label={`+ Agregar «${f.marcaLeida}»`} onPress={() => agregarMarca(f.marcaLeida!, f.key)} />
                              </>
                            ) : null}
                            <Btn small kind="ghost" label="+ Otra marca nueva" onPress={() => setNuevaMarca({ fila: f.key, texto: '' })} />
                          </Row>
                        ) : null}
                        {(() => {
                          const cs = contradicciones(it, f);
                          if (!cs.length) return null;
                          return (
                            <View style={{ marginTop: 8, backgroundColor: '#FFF4D6', borderColor: '#F2D27A', borderWidth: 1, borderRadius: 8, padding: 8 }}>
                              <Text style={{ color: '#6B4A00', fontWeight: '800', fontSize: 13 }}>⚠ Precio distinto en {it.cadena} este mes</Text>
                              {cs.map((c, j) => (
                                <Row key={j} style={{ marginTop: 4, alignItems: 'center', justifyContent: 'space-between' }}>
                                  <Text style={{ color: '#6B4A00', fontSize: 12, flexShrink: 1 }}>
                                    {c.origen === 'guardado' ? 'Ya guardado' : 'Otra foto en revisión'} ({c.fecha.split('-').reverse().join('-')}): normal {clp(c.normal)}{c.oferta ? ` · oferta ${clp(c.oferta)}` : ''}
                                  </Text>
                                  {c.fotoId || c.dataUri ? <Btn small kind="ghost" label="Ver foto" onPress={() => verPrevio(c)} /> : null}
                                </Row>
                              ))}
                              <Text style={{ color: '#6B4A00', fontSize: 11, marginTop: 4 }}>
                                Revisa si el fleje quedó sin cambiar o falta un destacado. Puedes guardar igual.
                              </Text>
                            </View>
                          );
                        })()}
                        <Row style={{ marginTop: 6, alignItems: 'center' }}>
                          <TextInput value={f.obs} onChangeText={(v) => updFila(it.key, f.key, { obs: v })} placeholder="Observación / texto del fleje" style={[ui.input, { flexGrow: 1, minWidth: 220, marginBottom: 0 }]} />
                          <Text style={{ fontSize: 12, color: C.muted }}>Efectivo {clp(efectivo(prev))} · {clp(porKg(prev))}/kg</Text>
                          {f.confianza === 'baja' && <Badge text="Revisar: lectura dudosa" tone="warn" />}
                          {err && <Text style={{ color: C.red, fontSize: 12, fontWeight: '700' }}>{err}</Text>}
                          {f.ok === undefined ? (
                            <Pressable onPress={() => upd(it.key, { filas: it.filas.filter((x) => x.key !== f.key) })}>
                              <Text style={{ color: C.red, fontSize: 18, paddingHorizontal: 6 }}>×</Text>
                            </Pressable>
                          ) : f.ok ? (
                            <Row style={{ alignItems: 'center' }}>
                              <Badge text="✓ Aprobada" tone="good" />
                              <Btn small kind="ghost" label="Deshacer" onPress={() => updFila(it.key, f.key, { ok: false })} />
                            </Row>
                          ) : (
                            <Row>
                              <Btn small label="✓ Correcto" disabled={!!err} onPress={() => updFila(it.key, f.key, { ok: true })} />
                              <Btn small kind="danger" label="✗ Incorrecto" onPress={() => upd(it.key, { filas: it.filas.filter((x) => x.key !== f.key) })} />
                            </Row>
                          )}
                        </Row>
                      </View>
                    );
                  })}
                </View>
              </View>
            </View>
          );
        })}
      </Card>

      <Card title="3. Guardar">
        <Row>
          <Text style={{ color: C.muted }}>
            {guardables.length} fotos · {totalFilas} precios listos{errores ? ` · ${errores} filas por corregir` : ''}
            {bloqueados ? ` · ${bloqueados} fotos con problemas no se guardarán` : ''}
            {sinAprobar ? ` · ${sinAprobar} fotos de terreno con filas sin visto bueno` : ''}
            {conContradiccion ? ` · ⚠ ${conContradiccion} ${conContradiccion === 1 ? 'precio distinto' : 'precios distintos'} a otros del mismo mes` : ''}
          </Text>
          <Btn label={guardando ? 'Guardando…' : 'Guardar todo'} onPress={guardar} disabled={!totalFilas || guardando} />
        </Row>
        {progreso && (
          <View style={{ marginTop: 14 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ color: C.ink, fontWeight: '700' }}>Guardando foto {Math.min(progreso.hechas + 1, progreso.total)} de {progreso.total}</Text>
              <Text style={{ color: C.brand, fontWeight: '800' }}>{Math.round((progreso.hechas / progreso.total) * 100)}%</Text>
            </Row>
            <View style={{ height: 12, borderRadius: 999, backgroundColor: C.brandSoft, overflow: 'hidden', marginTop: 6 }}>
              <View style={{ height: '100%', width: `${Math.max(4, (progreso.hechas / progreso.total) * 100)}%`, backgroundColor: C.brand, borderRadius: 999 }} />
            </View>
            {progreso.actual ? <Text style={{ color: C.muted, fontSize: 12, marginTop: 4 }}>{progreso.actual}</Text> : null}
            <Text style={{ color: C.muted, fontSize: 12, marginTop: 2 }}>No cierres ni recargues la página hasta que termine.</Text>
          </View>
        )}
        <Text style={{ color: C.muted, fontSize: 12, marginTop: 8 }}>
          Las fotos sin precios no se guardan. Una foto ya importada no vuelve a aparecer en el próximo análisis.
        </Text>
      </Card>
      <VisorFoto uri={visor?.dataUri ?? null} titulo={visor ? `${visor.cadena} · ${visor.fecha}` : ''} onClose={() => setVisor(null)} />
      <VisorFoto uri={visorPrevio?.uri ?? null} titulo={visorPrevio?.titulo} onClose={() => setVisorPrevio(null)} />
      <ResumenGuardado r={resumen} onClose={() => setResumen(null)} />
    </View>
  );
}

/** Subir fotos desde el teléfono en terreno: quedan en la nube hasta que la tarea mensual las baja y analiza. */
function Terreno({ cadenas, leidas }: { cadenas: string[]; leidas: string[] }) {
  const [cadena, setCadena] = useState(cadenas[0]);
  const [pend, setPend] = useState<R.FotoTerreno[] | null>(null);
  const [subiendo, setSubiendo] = useState('');
  const [verLista, setVerLista] = useState(false);
  const nombre = (slug: string) => cadenas.find((c) => R.slugCadena(c) === slug) ?? slug;

  const refrescar = async () => {
    try { setPend((await R.listarFotosTerreno()).filter((f) => !leidas.includes(f.ruta))); } catch (e: any) { aviso('No pude leer las fotos subidas', e?.message ?? String(e)); }
  };
  useEffect(() => { refrescar(); }, [leidas.join()]);

  const subir = async (camara: boolean) => {
    if (camara && Platform.OS !== 'web') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return;
    }
    const r = camara
      ? await ImagePicker.launchCameraAsync({ base64: true, quality: 0.8 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, base64: true, quality: 0.8 });
    if (r.canceled || !r.assets.length) return;
    let subidas = 0;
    let fallo = '';
    for (const [i, a] of r.assets.entries()) {
      setSubiendo(`Subiendo ${i + 1} de ${r.assets.length}…`);
      try {
        let uri = a.base64 ? `data:${a.mimeType ?? 'image/jpeg'};base64,${a.base64}` : a.uri;
        uri = await reducirImagen(uri, 2400, 0.85); // nítida para leer flejes, liviana para datos móviles
        await R.subirFotoTerreno(cadena, uri);
        subidas++;
      } catch (e: any) {
        fallo = e?.message ?? String(e);
        break;
      }
    }
    setSubiendo('');
    await refrescar();
    if (fallo) aviso('Subida incompleta', `${subidas} de ${r.assets.length} fotos subidas. Error: ${fallo}. Vuelve a intentar con las que faltan.`);
    else aviso('Listo', `${subidas} ${subidas === 1 ? 'foto subida' : 'fotos subidas'} a ${cadena}.`);
  };

  const quitar = async (f: R.FotoTerreno) => {
    try { await R.borrarFotoTerreno(f.ruta); await refrescar(); } catch (e: any) { aviso('No se pudo quitar', e?.message ?? String(e)); }
  };

  const porCadena = new Map<string, number>();
  (pend ?? []).forEach((f) => porCadena.set(nombre(f.slug), (porCadena.get(nombre(f.slug)) ?? 0) + 1));
  const hora = (f: R.FotoTerreno) => { const n = f.ruta.split('/').pop()!; return `${n.slice(11, 13)}:${n.slice(13, 15)}`; };

  return (
    <Card title="Fotos desde terreno">
      <Text style={{ color: C.muted, fontSize: 13, marginBottom: 10 }}>
        Elige la cadena y toma las fotos de los flejes. Quedan en la nube; cada noche a las 20:00 Claude las lee en el PC y al día siguiente aparecen abajo, en Revisar, con los precios propuestos para que des el visto bueno.
      </Text>
      <Row style={{ alignItems: 'flex-end' }}>
        <Select label="Cadena" value={cadena} options={cadenas} onChange={setCadena} style={{ minWidth: 180 }} compact />
        <Btn label="Tomar foto" disabled={!!subiendo} onPress={() => subir(true)} />
        <Btn kind="ghost" label="Elegir de la galería" disabled={!!subiendo} onPress={() => subir(false)} />
      </Row>
      {subiendo ? (
        <Row style={{ marginTop: 10, alignItems: 'center' }}>
          <ActivityIndicator color={C.brand} />
          <Text style={{ color: C.ink, fontWeight: '600' }}>{subiendo}</Text>
        </Row>
      ) : null}
      <View style={{ marginTop: 12 }}>
        {pend == null ? (
          <Text style={{ color: C.muted, fontSize: 13 }}>Revisando fotos subidas…</Text>
        ) : !pend.length ? (
          <Text style={{ color: C.muted, fontSize: 13 }}>No hay fotos esperando lectura.{leidas.length ? ` ${leidas.length} ya leídas: revísalas abajo.` : ''}</Text>
        ) : (
          <>
            <Text style={{ color: C.ink, fontWeight: '700', marginBottom: 4 }}>
              {pend.length} {pend.length === 1 ? 'foto espera' : 'fotos esperan'} la lectura de esta noche:{' '}
              <Text style={{ fontWeight: '400' }}>{[...porCadena].map(([c, n]) => `${c} ${n}`).join(' · ')}</Text>
            </Text>
            <Pressable onPress={() => setVerLista(!verLista)}>
              <Text style={{ color: C.brand, fontWeight: '600', paddingVertical: 4 }}>{verLista ? 'Ocultar lista' : 'Ver lista'}</Text>
            </Pressable>
            {verLista && pend.map((f) => (
              <Row key={f.ruta} style={{ justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderColor: C.line, paddingVertical: 6 }}>
                <Text style={{ color: C.ink, fontSize: 13, flexShrink: 1 }}>{nombre(f.slug)} · {f.fecha} {hora(f)}</Text>
                <Row>
                  {Platform.OS === 'web' && (
                    <Btn small kind="ghost" label="Ver" onPress={async () => { const u = await R.urlFotoTerreno(f.ruta); if (u) window.open(u, '_blank'); }} />
                  )}
                  <Btn small kind="danger" label="Quitar" onPress={() => quitar(f)} />
                </Row>
              </Row>
            ))}
          </>
        )}
      </View>
    </Card>
  );
}

type Resumen = {
  fotos: number; precios: number; total: number; pendientes: number; fallo: string | null;
  porCadena: Record<string, { fotos: number; precios: number }>;
};

/** Resumen al terminar de guardar, con los colores de Los Granos. */
function ResumenGuardado({ r, onClose }: { r: Resumen | null; onClose: () => void }) {
  if (!r) return null;
  const ok = !r.fallo;
  const dato = (valor: number, etiqueta: string) => (
    <View style={{ flex: 1, backgroundColor: C.brandSoft, borderRadius: 12, paddingVertical: 12, alignItems: 'center' }}>
      <Text style={{ fontSize: 28, fontWeight: '800', color: C.brandDark }}>{valor}</Text>
      <Text style={{ fontSize: 12, color: C.brandDark, fontWeight: '600' }}>{etiqueta}</Text>
    </View>
  );
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={ui.backdrop}>
        <View style={{ backgroundColor: C.card, borderRadius: 18, width: '100%', maxWidth: 400, overflow: 'hidden' }}>
          <View style={{ backgroundColor: ok ? C.brandDark : C.red, paddingVertical: 18, paddingHorizontal: 18, alignItems: 'center' }}>
            <Text style={{ color: '#fff', fontWeight: '800', letterSpacing: 2, fontSize: 12 }}>
              LOS GRANOS <Text style={{ color: C.accent }}>·</Text> COMPARADOR PVP
            </Text>
            <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: ok ? C.accent : '#fff', alignItems: 'center', justifyContent: 'center', marginTop: 12 }}>
              <Text style={{ fontSize: 28, color: ok ? '#fff' : C.red, fontWeight: '900' }}>{ok ? '✓' : '!'}</Text>
            </View>
            <Text style={{ color: '#fff', fontSize: 20, fontWeight: '800', marginTop: 10 }}>{ok ? 'Carga guardada' : 'Carga incompleta'}</Text>
          </View>
          <View style={{ padding: 18 }}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {dato(r.fotos, r.fotos === 1 ? 'foto guardada' : 'fotos guardadas')}
              {dato(r.precios, r.precios === 1 ? 'precio guardado' : 'precios guardados')}
            </View>
            {Object.keys(r.porCadena).length > 0 && (
              <View style={{ marginTop: 14 }}>
                {Object.entries(r.porCadena).map(([cad, v]) => (
                  <View key={cad} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }}>
                    <Text style={{ color: C.ink, fontWeight: '600' }}>{cad}</Text>
                    <Text style={{ color: C.muted }}>{v.fotos} {v.fotos === 1 ? 'foto' : 'fotos'} · {v.precios} {v.precios === 1 ? 'precio' : 'precios'}</Text>
                  </View>
                ))}
              </View>
            )}
            {r.fallo ? (
              <Text style={{ color: C.red, marginTop: 12, fontSize: 13 }}>
                Se detuvo en {r.fallo}. Las fotos que faltan siguen en pantalla para reintentar.
              </Text>
            ) : r.pendientes > 0 ? (
              <Text style={{ color: C.muted, marginTop: 12, fontSize: 13 }}>
                Quedan {r.pendientes} {r.pendientes === 1 ? 'foto' : 'fotos'} por revisar en pantalla.
              </Text>
            ) : null}
            <Pressable onPress={onClose} style={{ backgroundColor: C.brand, borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginTop: 16 }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 15 }}>Aceptar</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
