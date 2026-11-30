// Visor de foto a pantalla completa con zoom: pellizcar con dos dedos, doble toque, botones + / −, y arrastrar para moverse.
import React, { useRef, useState } from 'react';
import { GestureResponderEvent, Image, Modal, Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';

const MIN = 1;
const MAX = 6;
const limitar = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const distancia = (t: any[]) => Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);

export function VisorFoto({ uri, titulo, onClose }: { uri: string | null; titulo?: string; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const g = useRef<{ dist?: number; s0?: number; px?: number; py?: number; ultimoToque?: number }>({});

  const fijar = (s: number, x: number, y: number) => {
    s = limitar(s, MIN, MAX);
    // No dejar que la foto se salga del todo de la pantalla
    const mx = (width * (s - 1)) / 2;
    const my = (height * (s - 1)) / 2;
    setZ({ s, x: s === 1 ? 0 : limitar(x, -mx, mx), y: s === 1 ? 0 : limitar(y, -my, my) });
  };
  const cerrar = () => { setZ({ s: 1, x: 0, y: 0 }); onClose(); };

  const inicio = (e: GestureResponderEvent) => {
    const t = e.nativeEvent.touches as any[];
    if (t.length >= 2) {
      g.current.dist = distancia(t);
      g.current.s0 = z.s;
    } else if (t.length === 1) {
      g.current.px = t[0].pageX;
      g.current.py = t[0].pageY;
      const ahora = Date.now();
      if (g.current.ultimoToque && ahora - g.current.ultimoToque < 300) fijar(z.s > 1 ? 1 : 2.5, 0, 0); // doble toque
      g.current.ultimoToque = ahora;
    }
  };
  const mover = (e: GestureResponderEvent) => {
    const t = e.nativeEvent.touches as any[];
    if (t.length >= 2 && g.current.dist) {
      fijar((g.current.s0 ?? 1) * (distancia(t) / g.current.dist), z.x, z.y);
    } else if (t.length === 1 && z.s > 1 && g.current.px != null) {
      const dx = t[0].pageX - g.current.px;
      const dy = t[0].pageY - (g.current.py ?? 0);
      g.current.px = t[0].pageX;
      g.current.py = t[0].pageY;
      fijar(z.s, z.x + dx, z.y + dy);
    }
  };
  const fin = (e: GestureResponderEvent) => {
    const t = e.nativeEvent.touches as any[];
    if (t.length < 2) g.current.dist = undefined;
    if (t.length === 1) { g.current.px = t[0].pageX; g.current.py = t[0].pageY; }
  };

  const boton = (label: string, onPress: () => void) => (
    <Pressable onPress={onPress} style={{ backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10 }}>
      <Text style={{ color: '#fff', fontSize: 18, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );

  return (
    <Modal visible={!!uri} animationType="fade" onRequestClose={cerrar} transparent>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <View
          style={[{ flex: 1, overflow: 'hidden' }, Platform.OS === 'web' ? ({ touchAction: 'none' } as any) : null]}
          onTouchStart={inicio}
          onTouchMove={mover}
          onTouchEnd={fin}
          // Rueda del mouse en el computador
          {...(Platform.OS === 'web' ? { onWheel: (e: any) => fijar(z.s * (e.nativeEvent.deltaY < 0 ? 1.15 : 1 / 1.15), z.x, z.y) } : {})}
        >
          {uri ? (
            <Image
              source={{ uri }}
              resizeMode="contain"
              style={{ width, height, transform: [{ translateX: z.x }, { translateY: z.y }, { scale: z.s }] }}
            />
          ) : null}
        </View>
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <Text style={{ color: '#fff', flex: 1, fontWeight: '600' }} numberOfLines={1}>{titulo ?? ''}</Text>
          {boton('Cerrar ✕', cerrar)}
        </View>
        <View style={{ position: 'absolute', bottom: 24, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 12 }}>
          {boton('−', () => fijar(z.s / 1.5, z.x, z.y))}
          <Text style={{ color: '#fff', minWidth: 48, textAlign: 'center' }}>{Math.round(z.s * 100)}%</Text>
          {boton('+', () => fijar(z.s * 1.5, z.x, z.y))}
          {z.s > 1 && boton('Ajustar', () => fijar(1, 0, 0))}
        </View>
      </View>
    </Modal>
  );
}
