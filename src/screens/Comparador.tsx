import React, { useRef, useState } from 'react';
import { GestureResponderEvent, Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { Badge, Card, Empty, H, Row, Sub, Table } from '../components/ui';
import { useApp } from '../store/AppContext';
import { useAnalisis } from '../store/useAnalisis';
import { clp, LG, pct, periodoLabel } from '../logic/calc';
import { C } from '../theme';
import { TODAS } from '../types';

// Tamaño de la tabla en el teléfono (se recuerda en este navegador).
const TAMANOS = [{ k: 1, label: 'Normal' }, { k: 0.85, label: 'Chica' }, { k: 0.72, label: 'Mini' }];
const CLAVE_TAMANO = 'comparador.tamano';
const MIN_T = 0.55, MAX_T = 1.3;
const distancia = (t: any[]) => Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
const leerTamano = () => {
  try { const v = Platform.OS === 'web' ? Number(window.localStorage.getItem(CLAVE_TAMANO)) : NaN; return v >= MIN_T && v <= MAX_T ? v : 1; } catch { return 1; }
};

export default function Comparador() {
  const { cadena, periodo } = useApp();
  const a = useAnalisis();
  const telefono = useWindowDimensions().width < 600;
  const [tamano, setTamano] = useState(leerTamano);
  const k = telefono ? tamano : 1;
  const elegirTamano = (v: number) => { v = Math.round(Math.max(MIN_T, Math.min(MAX_T, v)) * 100) / 100; setTamano(v); try { if (Platform.OS === 'web') window.localStorage.setItem(CLAVE_TAMANO, String(v)); } catch {} };
  // Pellizcar la tabla con dos dedos la agranda o achica (solo teléfono).
  const pinza = useRef<{ d: number; t0: number } | null>(null);
  const tocar = (e: GestureResponderEvent) => {
    const t = e.nativeEvent.touches as any[];
    if (t.length >= 2) pinza.current = { d: distancia(t), t0: tamano };
  };
  const mover = (e: GestureResponderEvent) => {
    const t = e.nativeEvent.touches as any[];
    if (t.length >= 2 && pinza.current) elegirTamano(pinza.current.t0 * (distancia(t) / pinza.current.d));
  };
  const soltar = (e: GestureResponderEvent) => { if ((e.nativeEvent.touches as any[]).length < 2) pinza.current = null; };

  const cols = [
    { key: 'prod', label: 'Producto', w: telefono ? Math.round(134 * k) : 220 },
    ...a.marcas.map((m) => ({ key: 'm:' + m, label: m, w: telefono ? Math.round(80 * k) : m === LG ? 96 : 88, align: 'right' as const })),
    { key: 'comp', label: cadena === TODAS ? 'Prom. comp.' : `Prom. comp. ${cadena}`, w: Math.round(92 * k), align: 'right' as const },
    { key: 'idx', label: 'Índice LG', w: Math.round(90 * k), align: 'right' as const },
  ];

  const rows = a.porProducto.map((p) => {
    const cells: Record<string, React.ReactNode> = { prod: p.producto };
    const style: Record<string, any> = {};
    for (const m of a.marcas) {
      const v = p.marcas[m];
      if (v == null) { cells['m:' + m] = ''; continue; }
      const masBarata = m !== LG && p.lg != null && v < p.lg;
      cells['m:' + m] = (
        <Text style={{ fontSize: Math.round(13 * k * 10) / 10, fontWeight: m === LG ? '800' : '500', color: masBarata ? C.red : C.ink }}>{clp(v)}</Text>
      );
      if (m === LG) style['m:' + m] = { backgroundColor: C.brandSoft };
      if (masBarata) style['m:' + m] = { backgroundColor: C.redSoft };
    }
    cells.comp = clp(p.comp);
    cells.idx = p.indice == null ? '–' : <Badge text={pct(p.indice)} tone={p.indice > 1 ? 'bad' : 'good'} />;
    return { key: p.producto, cells, style };
  });

  return (
    <View>
      <H>Comparador</H>
      <Sub>
        $/kg por producto y marca · {cadena === TODAS ? 'promedio de todas las cadenas' : `solo precios de ${cadena} (sin promediar con otras cadenas)`} ·{' '}
        {periodoLabel(periodo)}
      </Sub>
      <Card
        right={
          <Row>
            <View style={{ width: 12, height: 12, backgroundColor: C.redSoft, borderWidth: 1, borderColor: C.red }} />
            <Text style={{ fontSize: 12, color: C.muted }}>Marca más barata que Los Granos</Text>
          </Row>
        }
        title={`${a.porProducto.length} productos · ${a.marcas.length} marcas`}
      >
        {telefono && rows.length > 0 && (
          <Row style={{ marginBottom: 10 }}>
            <Text style={{ fontSize: 12, color: C.muted, fontWeight: '600' }}>Tamaño de la tabla</Text>
            <View style={{ flexDirection: 'row', borderWidth: 1, borderColor: C.line, borderRadius: 999, overflow: 'hidden' }}>
              {TAMANOS.map((t) => (
                <Pressable key={t.k} onPress={() => elegirTamano(t.k)} style={{ paddingHorizontal: 14, paddingVertical: 6, backgroundColor: Math.abs(tamano - t.k) < 0.005 ? C.brand : '#fff' }}>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: Math.abs(tamano - t.k) < 0.005 ? '#fff' : C.ink }}>{t.label}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={{ fontSize: 12, color: C.muted }}>{Math.round(tamano * 100)}% · o pellizca la tabla</Text>
          </Row>
        )}
        {rows.length ? (
          <View
            onTouchStart={telefono ? tocar : undefined}
            onTouchMove={telefono ? mover : undefined}
            onTouchEnd={telefono ? soltar : undefined}
            // Con dos dedos achica la tabla en vez de hacer zoom a toda la página; con uno sigue deslizando.
            style={telefono && Platform.OS === 'web' ? ({ touchAction: 'pan-x pan-y' } as any) : undefined}
          >
            <Table cols={cols} rows={rows} fijas={a.marcas[0] === LG ? 2 : 1} escala={k} />
          </View>
        ) : <Empty text="Sin datos para estos filtros." />}
        {cadena === TODAS && rows.length > 0 && (
          <Text style={{ color: C.muted, fontSize: 12, marginTop: 10 }}>
            Con "Todas", cada $/kg es el promedio entre cadenas y el índice LG es el promedio de los índices de cada cadena
            (solo donde Los Granos y la competencia están en la misma cadena).
          </Text>
        )}
      </Card>
    </View>
  );
}
