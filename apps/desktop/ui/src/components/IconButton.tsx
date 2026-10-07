import React from 'react';
export function IconButton({ icon, onClick }: any) {
  return <button className="Button" onClick={onClick}>{icon}</button>;
}