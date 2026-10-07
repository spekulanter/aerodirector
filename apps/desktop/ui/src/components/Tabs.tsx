import React from 'react';
export function Tabs({ tabs, onChange }: Record<string, unknown>) {
  return <div className="Tabs">{tabs.map((t:string) => <button key={t} onClick={() => onChange(t)}>{t}</button>)}</div>;
}