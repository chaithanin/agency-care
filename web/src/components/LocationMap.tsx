import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export interface LatLng { lat: number; lng: number }

// Colored pins (divIcon) — avoids issues with leaflet's default marker assets
function pin(color: string) {
  return L.divIcon({
    className: '',
    html: `<div style="width:22px;height:22px;border-radius:50% 50% 50% 0;background:${color};transform:rotate(-45deg);border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 22],
  });
}

export default function LocationMap({
  current, candidate, height = '100%', onDragCurrent,
}: {
  current: LatLng | null;
  candidate: LatLng | null;
  height?: string | number;
  onDragCurrent?: (lat: number, lng: number) => void;
}) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const curRef = useRef<L.Marker | null>(null);
  const candRef = useRef<L.Marker | null>(null);
  const lineRef = useRef<L.Polyline | null>(null);

  // init map once
  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    const map = L.map(elRef.current, { center: [12.9236, 100.8825], zoom: 11, zoomControl: true });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap', maxZoom: 19,
    }).addTo(map);
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
  }, []);

  // update pins when current/candidate changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    // current (blue)
    if (current) {
      if (!curRef.current) {
        curRef.current = L.marker([current.lat, current.lng], { icon: pin('#2563EB'), draggable: !!onDragCurrent }).addTo(map);
        curRef.current.on('dragend', (e) => { const p = (e.target as L.Marker).getLatLng(); onDragCurrent?.(p.lat, p.lng); });
      } else {
        curRef.current.setLatLng([current.lat, current.lng]);
      }
      curRef.current.bindTooltip('Current coordinates', { direction: 'top' });
    } else if (curRef.current) { map.removeLayer(curRef.current); curRef.current = null; }

    // candidate (green)
    if (candidate) {
      if (!candRef.current) {
        candRef.current = L.marker([candidate.lat, candidate.lng], { icon: pin('#16A34A') }).addTo(map);
      } else {
        candRef.current.setLatLng([candidate.lat, candidate.lng]);
      }
      candRef.current.bindTooltip('Coordinates suggested by Google', { direction: 'top' });
    } else if (candRef.current) { map.removeLayer(candRef.current); candRef.current = null; }

    // connecting line + fit
    if (lineRef.current) { map.removeLayer(lineRef.current); lineRef.current = null; }
    if (current && candidate) {
      lineRef.current = L.polyline([[current.lat, current.lng], [candidate.lat, candidate.lng]], { color: '#DC2626', dashArray: '6', weight: 2 }).addTo(map);
      map.fitBounds(L.latLngBounds([[current.lat, current.lng], [candidate.lat, candidate.lng]]).pad(0.4));
    } else if (candidate) {
      map.setView([candidate.lat, candidate.lng], 16);
    } else if (current) {
      map.setView([current.lat, current.lng], 16);
    }
    setTimeout(() => map.invalidateSize(), 50);
  }, [current, candidate, onDragCurrent]);

  return <div ref={elRef} style={{ height, width: '100%', borderRadius: 8, overflow: 'hidden', zIndex: 0 }} />;
}
