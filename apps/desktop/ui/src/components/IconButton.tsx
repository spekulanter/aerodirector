import React from 'react';
export function IconButton({ icon, onClick }: Record<string, unknown>) {
  return <button className="Button" onClick={onClick}>{icon}</button>;
}