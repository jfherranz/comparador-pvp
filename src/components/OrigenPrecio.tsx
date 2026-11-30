// Globo que muestra de qué foto(s) salió un precio del comparador: foto, cadena, marca, fechas y precios.
import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { Btn, s as ui } from './ui';
import { FotoImg } from './FotoImg';
import { VisorFoto } from './VisorFoto';
import { useApp } from '../store/AppContext';
import { loadFoto } from '../store/storage';
import { REMOTO, urlFoto } from '../store/remoto';
import { clp, efectivo, LG, porKg } from '../logic/calc';
import { C } from '../theme';
import { Precio } from '../types';

const fecha = (iso?: string | null) => {
  if (!iso) return '–';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}-${m}-${a}`;
};

export function OrigenPrecio({ sel, filas, onClose }: {
  sel: { producto: string; marca: string; valor: number | null } | null;
  /** Precios ya filtrados por cadena y período (los mismos que usa la tabla). */
  filas: Precio[];
  onClose: () => void;
}) {
  const { fotos, precios } = useApp();
  const [visor, setVisor] = useState<{ uri: string; titulo: string } | null>(null);
  if (!sel) return null;

  // Mismo criterio que la tabla: por cadena vale el registro más reciente (empate de fecha: el último cargado).
  const delProducto = filas.filter((p) => p.producto === sel.producto && p.marca === sel.marca && porKg(p) != null);
  const ultimo = new Map<string, Precio>();
  for (const p of delProducto) { const u = ultimo.get(p.cadena); if (!u || p.fecha >= u.fecha) ultimo.set(p.cadena, p); }
  const lista = [...ultimo.values()].sort((a, b) => b.fecha.localeCompare(a.fecha));
  const anteriores = delProducto.length - lista.length;
  /** Se compara el precio normal (el de catálogo); si el fleje solo trae oferta, se usa esa. */
  const base = (p: Precio) => p.pvpNormal ?? efectivo(p);
  /** Precio anterior de la misma cadena, producto y marca (la foto más reciente antes de esta fecha, de cualquier mes). */
  const anterior = (p: Precio) => {
    let a: Precio | undefined;
    for (const q of precios) {
      if (q.cadena !== p.cadena || q.producto !== p.producto || q.marca !== p.marca || q.fecha >= p.fecha || base(q) == null) continue;
      if (!a || q.fecha >= a.fecha) a = q;
    }
    return a;
  };
  const variacion = (p: Precio) => {
    const a = anterior(p);
    const hoy = base(p);
    if (!a || hoy == null) return <Text style={{ color: C.muted, fontSize: 13, fontWeight: '600' }}>Sin precio anterior</Text>;
    const dif = hoy - base(a)!;
    const cuando = fecha(a.fecha);
    if (dif === 0) return <Text style={{ color: C.muted, fontSize: 13, fontWeight: '700' }}>= Sin cambio vs {cuando}</Text>;
    return (
      <Text style={{ color: dif > 0 ? C.red : C.green, fontSize: 13, fontWeight: '800' }}>
        {dif > 0 ? '▲' : '▼'} {clp(Math.abs(dif))} vs {cuando} ({clp(base(a))})
      </Text>
    );
  };
  const fotoDe = (id: string | null) => (id ? fotos.find((f) => f.id === id) : undefined);

  const ampliar = async (p: Precio) => {
    if (!p.fotoId) return;
    const uri = REMOTO ? await urlFoto(p.fotoId) : await loadFoto(p.fotoId);
    if (uri) setVisor({ uri, titulo: `${p.cadena} · ${p.marca} · ${fecha(p.fecha)}` });
  };

  const dato = (etiqueta: string, valor: string, fuerte = false) => (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 }}>
      <Text style={{ color: C.muted, fontSize: 13 }}>{etiqueta}</Text>
      <Text style={{ color: C.ink, fontSize: 13, fontWeight: fuerte ? '800' : '600' }}>{valor}</Text>
    </View>
  );

  return (
    <>
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <Pressable style={ui.backdrop} onPress={onClose}>
        <Pressable style={[ui.sheet, { maxHeight: '90%' }]} onPress={() => {}}>
          <Text style={ui.sheetTitle}>{sel.producto}</Text>
          <Text style={{ color: sel.marca === LG ? C.brand : C.muted, fontWeight: '700', marginBottom: 4 }}>
            {sel.marca} · {clp(sel.valor)}/kg
          </Text>
          <Text style={{ color: C.muted, fontSize: 12, marginBottom: 10 }}>
            Precio vigente: última foto del período{anteriores ? ` (hay ${anteriores} ${anteriores === 1 ? 'registro anterior' : 'registros anteriores'} de este mes que no se usan)` : ''}.
          </Text>
          <ScrollView style={{ flexGrow: 0 }}>
            {lista.map((p) => {
              const f = fotoDe(p.fotoId);
              return (
                <View key={p.id} style={{ borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 10, marginBottom: 10 }}>
                  {p.fotoId ? (
                    <Pressable onPress={() => ampliar(p)}>
                      <FotoImg id={p.fotoId} style={{ width: '100%', height: 200, borderRadius: 8, backgroundColor: '#111' }} />
                      <Text style={{ position: 'absolute', right: 8, bottom: 8, color: '#fff', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, fontSize: 12, fontWeight: '700' }}>
                        🔍 Ampliar
                      </Text>
                    </Pressable>
                  ) : (
                    <View style={{ height: 56, borderRadius: 8, backgroundColor: '#F0EEE8', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 }}>
                      <Text style={{ color: C.muted, fontSize: 12, textAlign: 'center' }}>Sin foto: precio de partida cargado desde el Excel</Text>
                    </View>
                  )}
                  <View style={{ marginTop: 8 }}>
                    {dato('Cadena', p.cadena, true)}
                    {dato('Marca', p.marca)}
                    {dato('Fecha de la foto', fecha(p.fecha))}
                    {f ? dato('Subida a la app', fecha(f.createdAt)) : null}
                    {dato('PVP normal', clp(p.pvpNormal))}
                    {p.pvpOferta ? dato('Oferta / mayor', clp(p.pvpOferta)) : null}
                    {dato('Formato', `${p.formato} g`)}
                    {dato('$/kg', clp(porKg(p)), true)}
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 3, gap: 8 }}>
                      <Text style={{ color: C.muted, fontSize: 13 }}>Variación precio normal</Text>
                      <View style={{ flexShrink: 1 }}>{variacion(p)}</View>
                    </View>
                    {p.obs ? <Text style={{ color: C.muted, fontSize: 12, marginTop: 4 }} numberOfLines={3}>{p.obs}</Text> : null}
                  </View>
                </View>
              );
            })}
          </ScrollView>
          <Btn label="Cerrar" kind="ghost" onPress={onClose} style={{ marginTop: 6 }} />
        </Pressable>
      </Pressable>
    </Modal>
    <VisorFoto uri={visor?.uri ?? null} titulo={visor?.titulo} onClose={() => setVisor(null)} />
    </>
  );
}
