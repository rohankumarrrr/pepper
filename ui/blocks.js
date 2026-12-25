(function (root) {
'use strict';

const I = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/>',
  utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  basket: '<path d="m15 11-1 9"/><path d="m19 11-4-7"/><path d="M2 11h20"/><path d="m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4"/><path d="M4.5 15.5h15"/><path d="m5 11 4-7"/><path d="m9 11 1 9"/>',
  martini: '<path d="M8 22h8"/><path d="M12 11v11"/><path d="m19 3-7 8-7-8Z"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
  fuel: '<path d="M3 22h12"/><path d="M4 9h10"/><path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18"/><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0V9.83a2 2 0 0 0-.59-1.42L18 5"/>',
  train: '<path d="M8 3.1V7a4 4 0 0 0 8 0V3.1"/><path d="m9 15-1-1"/><path d="m15 15 1-1"/><path d="M9 19c-2.8 0-5-2.2-5-5v-4a8 8 0 0 1 16 0v4c0 2.8-2.2 5-5 5Z"/><path d="m8 19-2 3"/><path d="m16 19 2 3"/>',
  dumbbell: '<path d="M14.4 14.4 9.6 9.6"/><path d="M18.66 21.49a2 2 0 1 1-2.83-2.83l-1.77 1.77a2 2 0 1 1-2.83-2.83l6.36-6.36a2 2 0 1 1 2.83 2.83l-1.77 1.77a2 2 0 1 1 2.83 2.83z"/><path d="m21.5 21.5-1.4-1.4"/><path d="M3.9 3.9 2.5 2.5"/><path d="M6.4 12.77a2 2 0 1 1-2.83-2.83l1.77-1.77a2 2 0 1 1-2.83-2.83l2.83-2.83a2 2 0 1 1 2.83 2.83l1.77-1.77a2 2 0 1 1 2.83 2.83z"/>',
  scissors: '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
  box: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="m7.5 4.27 9 5.15"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  spark: '<path d="M12 3v5M12 16v5M3 12h5M16 12h5M5.6 5.6l3.2 3.2M15.2 15.2l3.2 3.2M5.6 18.4l3.2-3.2M15.2 8.8l3.2-3.2"/>',
  briefcase: '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 17.5v-11"/>',
  tag: '<path d="M12.59 2.59A2 2 0 0 0 11.17 2H4a2 2 0 0 0-2 2v7.17a2 2 0 0 0 .59 1.41l8.7 8.7a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1"/>',
  bank: '<path d="M3 22h18"/><path d="M6 18v-7"/><path d="M10 18v-7"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M12 2 20 7H4z"/>',
  vault: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="12" cy="12" r="4"/><path d="M12 8v1M12 15v1M8 12h1M15 12h1"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/><path d="M6 15h3"/>',
  trend: '<path d="M22 7 13.5 15.5 8.5 10.5 2 17"/><path d="M16 7h6v6"/>',
  sprout: '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
  grad: '<path d="M21.42 10.92a1 1 0 0 0-.02-1.84L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.83l8.57 3.91a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  bed: '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
  pin: '<path d="M20 10c0 5-5.54 10.19-7.4 11.8a1 1 0 0 1-1.2 0C9.54 20.19 4 15 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  hammer: '<path d="m15 12-8.37 8.37a1 1 0 1 1-3-3L12 9"/><path d="m18 15 4-4"/><path d="m21.5 11.5-1.91-1.91A2 2 0 0 1 19 8.17V7l-2.26-2.26a6 6 0 0 0-4.2-1.76L9 2.96l.92.82A6.18 6.18 0 0 1 12 8.4V10l2 2h1.17a2 2 0 0 1 1.42.59L18.5 14.5"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8M16 13H8M16 17H8"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  coins: '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  ghost: '<path d="M9 10h.01"/><path d="M15 10h.01"/><path d="M12 2a8 8 0 0 0-8 8v12l3-3 2.5 2.5L12 19l2.5 2.5L17 19l3 3V10a8 8 0 0 0-8-8z"/>',
  city: '<rect width="16" height="20" x="4" y="2" rx="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  map: '<path d="M14.1 5.55a2 2 0 0 0 1.79 0l3.66-1.83A1 1 0 0 1 21 4.62v12.76a1 1 0 0 1-.55.9l-4.55 2.27a2 2 0 0 1-1.79 0l-4.21-2.1a2 2 0 0 0-1.79 0l-3.66 1.83A1 1 0 0 1 3 19.38V6.62a1 1 0 0 1 .55-.9l4.55-2.27a2 2 0 0 1 1.79 0z"/><path d="M15 5.76v15M9 3.24v15"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  layers: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  arrow: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  phone: '<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>',
  armchair: '<path d="M19 9V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v3"/><path d="M3 16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0z"/><path d="M5 18v2"/><path d="M19 18v2"/>',
  baby: '<path d="M9 12h.01"/><path d="M15 12h.01"/><path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5"/><path d="M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1"/>',
  bath: '<path d="M10 4 8 6"/><path d="M17 19v2"/><path d="M2 12h20"/><path d="M7 19v2"/><path d="M9 5 7.621 3.621A2.121 2.121 0 0 0 4 5v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>',
  beer: '<path d="M17 11h1a3 3 0 0 1 0 6h-1"/><path d="M9 12v6"/><path d="M13 12v6"/><path d="M14 7.5c-1 0-1.44.5-3 .5s-2-.5-3-.5-1.72.5-2.5.5a2.5 2.5 0 0 1 0-5c.78 0 1.57.5 2.5.5S9.44 2 11 2s2 1.5 3 1.5 1.72-.5 2.5-.5a2.5 2.5 0 0 1 0 5c-.78 0-1.5-.5-2.5-.5Z"/><path d="M5 8v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/>',
  bike: '<circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/>',
  book: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  bus: '<path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>',
  cake: '<path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8"/><path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1"/><path d="M2 21h20"/><path d="M7 8v3"/><path d="M12 8v3"/><path d="M17 8v3"/><path d="M7 4h.01"/><path d="M12 4h.01"/><path d="M17 4h.01"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  film: '<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  coffee: '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
  compass: '<path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"/><circle cx="12" cy="12" r="10"/>',
  flower: '<path d="M12 5a3 3 0 1 1 3 3m-3-3a3 3 0 1 0-3 3m3-3v1M9 8a3 3 0 1 0 3 3M9 8h1m5 0a3 3 0 1 1-3 3m3-3h-1m-2 3v-1"/><circle cx="12" cy="8" r="2"/><path d="M12 10v12"/><path d="M12 22c4.2 0 7-1.667 7-5-4.2 0-7 1.667-7 5Z"/><path d="M12 22c-4.2 0-7-1.667-7-5 4.2 0 7 1.667 7 5Z"/>',
  game: '<line x1="6" x2="10" y1="11" y2="11"/><line x1="8" x2="8" y1="9" y2="13"/><line x1="15" x2="15.01" y1="12" y2="12"/><line x1="18" x2="18.01" y1="10" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"/>',
  gem: '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
  glasses: '<circle cx="6" cy="15" r="4"/><circle cx="18" cy="15" r="4"/><path d="M14 15a2 2 0 0 0-2-2 2 2 0 0 0-2 2"/><path d="M2.5 13 5 7c.7-1.3 1.4-2 3-2"/><path d="M21.5 13 19 7c-.7-1.3-1.5-2-3-2"/>',
  headphones: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
  icecream: '<path d="m7 11 4.08 10.35a1 1 0 0 0 1.84 0L17 11"/><path d="M17 7A5 5 0 0 0 7 7"/><path d="M17 7a2 2 0 0 1 0 4H7a2 2 0 0 1 0-4"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
  lamp: '<path d="M8 2h8l4 10H4L8 2Z"/><path d="M12 12v6"/><path d="M8 22v-2c0-1.1.9-2 2-2h4a2 2 0 0 1 2 2v2H8Z"/>',
  landmark: '<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
  laptop: '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>',
  luggage: '<path d="M6 20a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2"/><path d="M8 18V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v14"/><path d="M10 20h4"/><circle cx="16" cy="20" r="2"/><circle cx="8" cy="20" r="2"/>',
  mountain: '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  package: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7"/><path d="m7.5 4.27 9 5.15"/>',
  paintbrush: '<path d="m14.622 17.897-10.68-2.913"/><path d="M18.376 2.622a1 1 0 1 1 3.002 3.002L17.36 9.643a.5.5 0 0 0 0 .707l.944.944a2.41 2.41 0 0 1 0 3.408l-.944.944a.5.5 0 0 1-.707 0L8.354 7.348a.5.5 0 0 1 0-.707l.944-.944a2.41 2.41 0 0 1 3.408 0l.944.944a.5.5 0 0 0 .707 0z"/><path d="M9 8c-1.804 2.71-3.97 3.46-6.583 3.948a.507.507 0 0 0-.302.819l7.32 8.883a1 1 0 0 0 1.185.204C12.735 20.405 16 16.792 16 15"/>',
  party: '<path d="M5.8 11.3 2 22l10.7-3.79"/><path d="M4 3h.01"/><path d="M22 8h.01"/><path d="M15 2h.01"/><path d="M22 20h.01"/><path d="m22 2-2.24.75a2.9 2.9 0 0 0-1.96 3.12c.1.86-.57 1.63-1.45 1.63h-.38c-.86 0-1.6.6-1.76 1.44L14 10"/><path d="m22 13-.82-.33c-.86-.34-1.82.2-1.98 1.11c-.11.7-.72 1.22-1.43 1.22H17"/><path d="m11 2 .33.82c.34.86-.2 1.82-1.11 1.98C9.52 4.9 9 5.52 9 6.23V7"/><path d="M11 13c1.93 1.93 2.83 4.17 2 5-.83.83-3.07-.07-5-2-1.93-1.93-2.83-4.17-2-5 .83-.83 3.07.07 5 2Z"/>',
  paw: '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
  pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
  pizza: '<path d="m12 14-1 1"/><path d="m13.75 18.25-1.25 1.42"/><path d="M17.775 5.654a15.68 15.68 0 0 0-12.121 12.12"/><path d="M18.8 9.3a1 1 0 0 0 2.1 7.7"/><path d="M21.964 20.732a1 1 0 0 1-1.232 1.232l-18-5a1 1 0 0 1-.695-1.232A19.68 19.68 0 0 1 15.732 2.037a1 1 0 0 1 1.232.695z"/>',
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
  ship: '<path d="M2 21c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1 .6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M19.38 20A11.6 11.6 0 0 0 21 14l-9-4-9 4c0 2.9.94 5.34 2.81 7.76"/><path d="M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6"/><path d="M12 10v4"/><path d="M12 2v3"/>',
  shirt: '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
  sofa: '<path d="M20 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v3"/><path d="M2 16a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0z"/><path d="M4 18v2"/><path d="M20 18v2"/><path d="M12 4v9"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/>',
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  tent: '<path d="M3.5 21 14 3"/><path d="M20.5 21 10 3"/><path d="M15.5 21 12 15l-3.5 6"/><path d="M2 21h20"/>',
  palm: '<path d="M13 8c0-2.76-2.46-5-5.5-5S2 5.24 2 8h2l1-1 1 1h4"/><path d="M13 7.14A5.82 5.82 0 0 1 16.5 6c3.04 0 5.5 2.24 5.5 5h-3l-1-1-1 1h-3"/><path d="M5.89 9.71c-2.15 2.15-2.3 5.47-.35 7.43l4.24-4.25.7-.7.71-.71 2.12-2.12c-1.95-1.96-5.27-1.8-7.42.35"/><path d="M11 15.5c.5 2.5-.17 4.5-1 6.5h4c2-5.5-.5-12-1-14"/>',
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  tv: '<rect width="20" height="15" x="2" y="7" rx="2" ry="2"/><polyline points="17 2 12 7 7 2"/>',
  umbrella: '<path d="M22 12a10.06 10.06 1 0 0-20 0Z"/><path d="M12 12v8a2 2 0 0 0 4 0"/><path d="M12 2v1"/>',
  wine: '<path d="M8 22h8"/><path d="M7 10h10"/><path d="M12 15v7"/><path d="M12 15a5 5 0 0 0 5-5c0-2-.5-4-2-8H9c-1.5 4-2 6-2 8a5 5 0 0 0 5 5Z"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
};

const PICK = [
  ['Travel', [['plane', 'commute', 'Flight', 'airfare airline plane'], ['car', 'gym', 'Car', 'rental drive uber lyft taxi'], ['train', 'gym', 'Train', 'rail subway metro transit'],
    ['bus', 'gym', 'Bus', 'coach shuttle'], ['bike', 'gym', 'Bike', 'cycle scooter'], ['ship', 'commute', 'Boat', 'cruise ferry ship'], ['luggage', 'commute', 'Luggage', 'suitcase bag packing'],
    ['bed', 'nightlife', 'Lodging', 'hotel airbnb stay hostel bed'], ['tent', 'groceries', 'Camping', 'tent'], ['mountain', 'groceries', 'Mountains', 'hike ski trek'],
    ['palm', 'events', 'Beach', 'palm island tropical'], ['sun', 'events', 'Sun', 'summer weather'], ['umbrella', 'commute', 'Umbrella', 'rain beach'], ['compass', 'commute', 'Compass', 'explore'],
    ['map', 'commute', 'Map', 'route guide'], ['pin', 'commute', 'Place', 'location pin'], ['landmark', 'rent', 'Landmark', 'museum monument'], ['city', 'rent', 'City', 'building downtown']]],
  ['Food and drink', [['utensils', 'restaurants', 'Food', 'meal restaurant dinner lunch'], ['coffee', 'restaurants', 'Coffee', 'cafe breakfast'], ['pizza', 'restaurants', 'Pizza', 'takeout'],
    ['cake', 'events', 'Cake', 'birthday dessert'], ['icecream', 'restaurants', 'Ice cream', 'dessert treat'], ['basket', 'groceries', 'Groceries', 'market'],
    ['wine', 'nightlife', 'Wine', 'bar drinks'], ['beer', 'nightlife', 'Beer', 'bar pub'], ['martini', 'nightlife', 'Cocktails', 'club drinks']]],
  ['Fun', [['ticket', 'events', 'Tickets', 'show concert tour'], ['music', 'events', 'Music', 'concert festival'], ['film', 'events', 'Movie', 'film cinema'],
    ['game', 'subscriptions', 'Games', 'gaming'], ['party', 'events', 'Party', 'celebration'], ['camera', 'subscriptions', 'Camera', 'photos'], ['book', 'subscriptions', 'Books', 'reading'],
    ['trophy', 'events', 'Trophy', 'race sport win'], ['ghost', 'events', 'Halloween', 'ghost costume spooky'], ['gift', 'events', 'Gift', 'present'], ['star', 'events', 'Star', 'favorite special'],
    ['sparkles', 'software', 'Sparkles', 'special magic']]],
  ['Shopping', [['bag', 'clothes', 'Shopping', 'bag'], ['shirt', 'clothes', 'Clothes', 'shirt outfit costume'], ['gem', 'clothes', 'Jewelry', 'gem ring'],
    ['glasses', 'clothes', 'Glasses', 'sunglasses eyewear'], ['tag', 'other', 'Tag', 'price item'], ['package', 'gas', 'Package', 'delivery order'], ['box', 'gas', 'Box', 'storage moving']]],
  ['Home and tech', [['home', 'rent', 'Home', 'house apartment'], ['sofa', 'gas', 'Sofa', 'couch furniture'], ['armchair', 'gas', 'Chair', 'armchair seat'], ['lamp', 'subscriptions', 'Lamp', 'light'],
    ['bath', 'wellness', 'Bath', 'bathroom shower'], ['key', 'rent', 'Keys', 'deposit move lease'], ['wrench', 'project', 'Repair', 'fix tools wrench'], ['hammer', 'project', 'Build', 'tools hammer'],
    ['paintbrush', 'project', 'Paint', 'art decor brush'], ['plug', 'subscriptions', 'Plug', 'cable charger'], ['zap', 'subscriptions', 'Power', 'electric tech'], ['laptop', 'subscriptions', 'Laptop', 'computer'],
    ['monitor', 'subscriptions', 'Monitor', 'screen display'], ['phone', 'subscriptions', 'Phone', 'mobile'], ['tv', 'subscriptions', 'TV', 'television'], ['headphones', 'subscriptions', 'Headphones', 'audio']]],
  ['Life', [['heart', 'wellness', 'Health', 'heart'], ['pill', 'wellness', 'Medicine', 'pharmacy pill'], ['dumbbell', 'gym', 'Fitness', 'gym workout'], ['scissors', 'selfcare', 'Grooming', 'haircut scissors'],
    ['baby', 'wellness', 'Baby', 'kids'], ['paw', 'groceries', 'Pet', 'dog cat paw'], ['flower', 'groceries', 'Flowers', 'bouquet'], ['sprout', 'groceries', 'Plants', 'garden'],
    ['grad', 'plan', 'School', 'graduation college'], ['briefcase', 'business', 'Work', 'business'], ['shield', 'rent', 'Insurance', 'visa passport protection'], ['file', 'tax', 'Documents', 'forms paperwork'],
    ['card', 'debt', 'Fees', 'card payment'], ['coins', 'plan', 'Money', 'cash coins']]],
];
const PICK_HUE = Object.fromEntries(PICK.flatMap(([, list]) => list.map(([n, h]) => [n, `var(--c-${h})`])));
const pickHue = name => PICK_HUE[name] || 'var(--c-other)';
const hasIcon = name => !!(name && I[name]);
const CATS = {
  rent: ['home', 'rent'], restaurants: ['utensils', 'restaurants'], groceries: ['basket', 'groceries'], nightlife: ['martini', 'nightlife'],
  wellness: ['heart', 'wellness'], gas: ['fuel', 'gas'], commute: ['train', 'commute'], gym: ['dumbbell', 'gym'], selfCare: ['scissors', 'selfcare'],
  other: ['box', 'other'], clothes: ['bag', 'clothes'], subscriptions: ['repeat', 'subscriptions'], software: ['spark', 'software'],
  business: ['briefcase', 'business'], events: ['gift', 'events'], debt: ['receipt', 'debt'], oneTime: ['tag', 'other'],
};
const cat = key => { const k = String(key || '').replace(/^events\//, ''); const c = CATS[key] || CATS[k] || (/^events\//.test(key) ? CATS.events : ['tag', 'other']); return { icon: c[0], hue: `var(--c-${c[1]})` }; };
const BANKS = [[/ally\b/i, 'A', 'ally'], [/amex gold|american express gold/i, 'A', 'amexgold'], [/amex|american express/i, 'A', 'amex'], [/bank of america/i, 'B', 'bofa'], [/capital one/i, 'C', 'capitalone'], [/chase/i, 'C', 'chase'], [/\bciti(bank)?\b/i, 'C', 'citi'], [/discover/i, 'D', 'discover'], [/fidelity/i, 'F', 'fidelity'], [/robinhood/i, 'R', 'robinhood'], [/schwab/i, 'S', 'schwab'], [/sofi/i, 'S', 'sofi'], [/synchrony/i, 'S', 'synchrony'], [/vanguard/i, 'V', 'vanguard'], [/wells fargo/i, 'W', 'wellsfargo'], [/student loan/i, 'L', 'debt']];
const bank = name => { const b = BANKS.find(([re]) => re.test(name || '')); return b ? { mono: b[1], hue: `var(--c-${b[2]})` } : { mono: String(name || '?').trim().charAt(0).toUpperCase(), hue: 'var(--c-other)' }; };

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function sprite() {
  if (typeof document === 'undefined' || document.getElementById('pp-icons')) return;
  const s = `<svg id="pp-icons" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">${Object.entries(I).map(([k, d]) => `<symbol id="i-${k}" viewBox="0 0 24 24">${d}</symbol>`).join('')}</svg>`;
  (document.body || document.documentElement).insertAdjacentHTML('afterbegin', s);
}
if (typeof document !== 'undefined') { if (document.body) sprite(); else document.addEventListener('DOMContentLoaded', sprite); }

const icon = (name, cls) => `<svg class="ico${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${I[name] ? name : 'tag'}"/></svg>`;
const glyph = (name, hue, size, label) => `<span class="glyph${size ? ' ' + size : ''}" style="--h:${hue}"${label ? ` role="img" aria-label="${esc(label)}"` : ' aria-hidden="true"'}>${icon(name)}</span>`;
const mono = (letters, hue, size) => `<span class="glyph mono${size ? ' ' + size : ''}" style="--h:${hue}" aria-hidden="true">${esc(letters)}</span>`;
const catGlyph = (key, size) => { const c = cat(key); return glyph(c.icon, c.hue, size); };
const bankGlyph = (name, size) => { const b = bank(name); return mono(b.mono, b.hue, size); };

function money(v, o) {
  o = o || {};
  if (v == null || !isFinite(v)) return '<span class="fig">—</span>';
  const neg = v < 0, cents100 = Math.round(Math.abs(v) * 100);
  const withCents = o.cents != null ? o.cents : cents100 < 10000 && cents100 % 100 !== 0;
  const whole = withCents ? Math.floor(cents100 / 100) : Math.round(cents100 / 100), c = String(cents100 % 100).padStart(2, '0');
  const sign = neg ? '−' : o.sign && v > 0 ? '+' : '';
  return `<span class="fig">${sign}<span class="fig-cur">$</span>${whole.toLocaleString('en-US')}${withCents ? `<span class="fig-c">.${c}</span>` : ''}</span>`;
}
const delta = (tone, arrow, text, words) => `<span class="chg t-${tone || 'flat'}">${arrow === 'up' ? '▲' : arrow === 'down' ? '▼' : '●'} ${text}</span>${words ? ` <span class="chg-w">${words}</span>` : ''}`;
const hero = o => `<div class="hero${o.size ? ' ' + o.size : ''}"><p class="hero-l">${o.label}${o.info ? info(o.info) : ''}</p><p class="hero-v">${o.value}${o.unit ? `<span class="hero-u">${o.unit}</span>` : ''}</p>${o.delta ? `<p class="hero-d">${o.delta}</p>` : ''}</div>`;
const info = text => `<button type="button" class="info-dot" data-info="${esc(text)}" aria-label="${esc(text)}">${icon('info')}</button>`;
const dot = (tone, words) => `<span class="sdot t-${tone || 'flat'}">${words}</span>`;

function meter(o) {
  const max = Math.max(1e-9, +o.max || 1), room = o.room == null ? 0 : o.room, span = max * (1 + room);
  const v = Math.max(0, +o.value || 0), within = Math.min(v, max), over = Math.max(0, Math.min(v, span) - max);
  const pct = x => (Math.min(span, x) / span * 100).toFixed(2) + '%';
  return `<span class="meter t-${o.tone || 'good'}${room ? ' roomy' : ''}"${o.hue ? ` style="--tone:${o.hue}"` : ''}${o.label ? ` role="img" aria-label="${esc(o.label)}"` : ' aria-hidden="true"'}>${room ? `<em style="left:${pct(max)}"></em>` : ''}<i style="width:${pct(within)}"></i>${over > 0 ? `<s style="left:${pct(max)};width:${pct(over)}"></s>` : ''}${o.mark != null ? `<b style="left:${pct(Math.max(0, +o.mark))}"></b>` : ''}</span>`;
}
function ring(o) {
  const s = o.size || 64, w = o.stroke || 5, r = (s - w) / 2, C = 2 * Math.PI * r, p = Math.max(0, Math.min(1, +o.pct || 0));
  const tone = o.tone || (o.pct > 1 ? 'bad' : 'good');
  return `<span class="ring t-${tone}" style="--s:${s}px"${o.label ? ` role="img" aria-label="${esc(o.label)}"` : ''}><svg viewBox="0 0 ${s} ${s}" aria-hidden="true"><circle class="ring-t" cx="${s / 2}" cy="${s / 2}" r="${r}" stroke-width="${w}" style="--rw:${w}px"/><circle class="ring-v" cx="${s / 2}" cy="${s / 2}" r="${r}" stroke-width="${w}" style="--rw:${w}px" stroke-dasharray="${(C * p).toFixed(2)} ${C.toFixed(2)}" transform="rotate(-90 ${s / 2} ${s / 2})"/></svg>${o.inner ? `<span class="ring-in">${o.inner}</span>` : ''}</span>`;
}
let uid = 0;
function smoothPath(P) {
  const n = P.length;
  if (n < 3) return 'M' + P.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L');
  const d = [], m = new Array(n);
  for (let k = 0; k < n - 1; k++) d.push((P[k + 1][1] - P[k][1]) / ((P[k + 1][0] - P[k][0]) || 1));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let k = 1; k < n - 1; k++) m[k] = d[k - 1] * d[k] <= 0 ? 0 : (d[k - 1] + d[k]) / 2;
  for (let k = 0; k < n - 1; k++) {
    if (d[k] === 0) { m[k] = 0; m[k + 1] = 0; continue; }
    const a = m[k] / d[k], b = m[k + 1] / d[k], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[k] = t * a * d[k]; m[k + 1] = t * b * d[k]; }
  }
  let out = `M${P[0][0].toFixed(1)},${P[0][1].toFixed(1)}`;
  for (let k = 0; k < n - 1; k++) {
    const dx = (P[k + 1][0] - P[k][0]) / 3;
    out += `C${(P[k][0] + dx).toFixed(1)},${(P[k][1] + m[k] * dx).toFixed(1)} ${(P[k + 1][0] - dx).toFixed(1)},${(P[k + 1][1] - m[k + 1] * dx).toFixed(1)} ${P[k + 1][0].toFixed(1)},${P[k + 1][1].toFixed(1)}`;
  }
  return out;
}
function spark(values, o) {
  o = o || {};
  const vs = values.filter(v => v != null && isFinite(v));
  if (vs.length < (o.min || 8)) return o.fallback || '';
  const W = o.w || 240, H = o.h || 56, padX = 4, padY = 5;
  const lo0 = Math.min(...vs), hi0 = Math.max(...vs), mid = (lo0 + hi0) / 2;
  const span = Math.max(hi0 - lo0, Math.abs(mid) * (o.floor == null ? 0.06 : o.floor), 1), lo = mid - span / 2;
  const X = k => padX + k / (vs.length - 1) * (W - padX * 2), Y = v => padY + (1 - (v - lo) / span) * (H - padY * 2);
  const P = vs.map((v, k) => [X(k), Y(v)]), line = smoothPath(P), id = 'sp' + (++uid), last = P[P.length - 1];
  const style = o.hue ? ` style="--tone:${o.hue}"` : '';
  return `<span class="spark-w"${style}><svg class="spark t-${o.tone || 'flat'}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".24"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>${o.fill === false ? '' : `<path d="${line}L${last[0].toFixed(1)},${H}L${P[0][0].toFixed(1)},${H}Z" fill="url(#${id})"/>`}<path d="${line}" class="spark-l" vector-effect="non-scaling-stroke"/></svg><i class="spark-dot t-${o.tone || 'flat'}" style="left:${(last[0] / W * 100).toFixed(2)}%;top:${(last[1] / H * 100).toFixed(2)}%"></i></span>`;
}
const rows = (items, cls) => `<ul class="rows${cls ? ' ' + cls : ''}">${items.map(it => {
  const inner = `${it.glyph || ''}<span class="row-t"><b>${it.title}</b>${it.sub ? `<small>${it.sub}</small>` : ''}</span>${it.mid != null ? `<span class="row-m">${it.mid}</span>` : ''}<span class="row-v">${it.value != null ? `<b>${it.value}</b>` : ''}${it.valueSub ? `<small>${it.valueSub}</small>` : ''}</span>${it.after || ''}`;
  return `<li class="row${it.mid != null ? ' has-m' : ''}${it.glyph ? '' : ' no-g'}${it.cls ? ' ' + it.cls : ''}"${it.style ? ` style="${it.style}"` : ''}>${it.href ? `<a class="row-a" href="${it.href}">${inner}</a>${it.over || ''}` : inner}</li>`;
}).join('')}</ul>`;
function strip(days, o) {
  const pick = o && o.pick;
  return `<div class="strip" role="${pick ? 'group' : 'list'}"${pick && o.label ? ` aria-label="${esc(o.label)}"` : ''}>${days.map(d => {
    const has = d.marks && d.marks.length, btn = pick && has, tag = btn ? 'button' : 'div';
    return `<${tag} class="strip-d${d.today ? ' today' : ''}${has ? ' has' : ''}"${btn ? ` type="button" data-day="${esc(d.date)}" aria-pressed="false"` : pick ? '' : ' role="listitem"'} aria-label="${esc(d.aria || d.date)}"><span>${d.dow}</span><b>${d.day}</b><i>${(d.marks || []).slice(0, 3).map(h => `<em style="--h:${h}"></em>`).join('')}</i></${tag}>`;
  }).join('')}</div>`;
}

function paceLine(o) {
  const W = o.w || 560, H = o.h || 132, m = { l: 2, r: 2, t: 10, b: 4 }, n = o.plan.length, known = o.actual.length;
  if (n < 2) return '';
  const top = Math.max(1, o.budget || 0, ...o.plan, ...o.actual) * 1.08;
  const X = k => m.l + k / (n - 1) * (W - m.l - m.r), Y = v => m.t + (1 - v / top) * (H - m.t - m.b);
  const toneAt = k => (o.actual[k] > (o.budget || Infinity) + 0.5 ? 'bad' : o.actual[k] > o.plan[k] + 0.5 ? 'warn' : 'good');
  let s = `<svg class="pace-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(o.label || 'Spending against the plan')}">`;
  if (o.budget) s += `<line class="pace-b" x1="${m.l}" x2="${W - m.r}" y1="${Y(o.budget).toFixed(1)}" y2="${Y(o.budget).toFixed(1)}" vector-effect="non-scaling-stroke"/>`;
  s += `<path class="pace-p" d="M${o.plan.map((v, k) => `${X(k).toFixed(1)},${Y(v).toFixed(1)}`).join('L')}" vector-effect="non-scaling-stroke"/>`;
  for (let k = 1, start = 0; k <= known; k++) {
    if (k < known && toneAt(k) === toneAt(start)) continue;
    const seg = []; for (let j = Math.max(0, start - 1); j < k; j++) seg.push(`${X(j).toFixed(1)},${Y(o.actual[j]).toFixed(1)}`);
    if (seg.length > 1) s += `<path class="pace-a t-${toneAt(start)}" d="M${seg.join('L')}" vector-effect="non-scaling-stroke"/>`;
    start = k;
  }
  s += '</svg>';
  const last = known - 1;
  const end = last >= 0 ? `<span class="pace-end t-${toneAt(last)}" style="left:${(X(last) / W * 100).toFixed(2)}%;top:${(Y(o.actual[last]) / H * 100).toFixed(2)}%"></span>` : '';
  const pill = o.verdict && last >= 0 ? `<span class="pace-pill t-${toneAt(last)}${X(last) / W < 0.3 ? ' r' : ''}" style="left:${(X(last) / W * 100).toFixed(2)}%;top:${(Y(o.actual[last]) / H * 100).toFixed(2)}%">${o.verdict}</span>` : '';
  return `<div class="pace-wrap" style="--ar:${W}/${H}">${s}${end}${pill}</div>`;
}

function waterfall(steps, o) {
  o = o || {};
  let run = 0;
  const pts = steps.map(st => { const from = st.kind === 'total' || st.kind === 'start' ? 0 : run; const to = st.kind === 'total' || st.kind === 'start' ? st.value : run + st.value; run = to; return Object.assign({}, st, { from, to }); });
  const all = pts.flatMap(p => [p.from, p.to]).concat(0), lo = Math.min(...all), hi = Math.max(...all), span = (hi - lo) || 1;
  const X = v => ((v - lo) / span * 100).toFixed(2) + '%', zero = lo < 0 ? `<em style="left:${X(0)}"></em>` : '';
  return `<div class="wf">${pts.map((p, k) => {
    const neg = (p.kind === 'start' || p.kind === 'total') && p.value < 0, w = Math.abs(p.to - p.from) / span * 100;
    const up = k > 0 ? `<s class="wf-up" style="left:${X(pts[k - 1].to)}"></s>` : '', down = k < pts.length - 1 ? `<s class="wf-dn" style="left:${X(p.to)}"></s>` : '';
    const hue = p.kind === 'total' ? `var(--${p.value < 0 ? 'bad' : 'good'})` : neg ? 'var(--bad)' : p.hue;
    return `<div class="wf-r ${p.kind || (p.value < 0 ? 'out' : 'in')}${neg ? ' neg' : ''}"><span class="wf-l">${p.glyph || ''}<span>${p.label}${p.sub ? `<small>${p.sub}</small>` : ''}</span></span><span class="wf-bar"><span class="wf-in">${zero}${up}${down}<i style="left:${X(Math.min(p.from, p.to))};width:${Math.max(0.6, w).toFixed(2)}%${hue ? `;--wf:${hue}` : ''}"></i></span></span><b>${p.kind === 'total' || p.kind === 'start' ? money(p.value, { cents: o.cents }) : money(p.value, { sign: true, cents: o.cents })}</b></div>`; }).join('')}</div>`;
}

if (typeof document !== 'undefined') {
  const K = () => root.Kit || {};
  const show = (b, ev) => { if (K().placeTip) K().placeTip(ev, `<div class="tip-p">${esc(b.dataset.info)}</div>`); };
  document.addEventListener('pointerover', e => { const b = e.target.closest && e.target.closest('.info-dot'); if (b) show(b, e); });
  document.addEventListener('pointerout', e => { if (e.target.closest && e.target.closest('.info-dot') && K().hideTip) K().hideTip(); });
  document.addEventListener('focusin', e => { const b = e.target.closest && e.target.closest('.info-dot'); if (!b) return; const r = b.getBoundingClientRect(); show(b, { clientX: r.right, clientY: r.bottom }); });
  document.addEventListener('focusout', e => { if (e.target.closest && e.target.closest('.info-dot') && K().hideTip) K().hideTip(); });
}

root.Blocks = { icon, glyph, mono, cat, catGlyph, bank, bankGlyph, money, delta, hero, info, dot, meter, ring, spark, rows, strip, paceLine, waterfall, icons: Object.keys(I), sprite, PICK, pickHue, hasIcon };
})(typeof window !== 'undefined' ? window : globalThis);
