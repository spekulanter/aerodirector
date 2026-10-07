import React from 'react';
import { Button } from '../components/Button';
export function QuickAdjust({ setScreen }: any) {
  return <div className="Home"><h2>Quick Adjust</h2><div className="Home-actions"><Button onClick={() => setScreen('Studio')}>Back</Button></div></div>;
}