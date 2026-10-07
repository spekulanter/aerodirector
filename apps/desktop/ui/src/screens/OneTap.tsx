import React from 'react';
import { Button } from '../components/Button';
export function OneTap({ setScreen }: Record<string, unknown>) {
  return <div className="Home"><h2>One Tap</h2><div className="Home-actions"><Button onClick={() => setScreen('Home')}>Back</Button></div></div>;
}