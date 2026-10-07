import React from 'react';
export function Tabs({ tabs, onChange }: any) {
  return <div className="Tabs">{tabs.map((t:any) => <button key={t} onClick={() => onChange(t)}>{t}</button>)}</div>;
}