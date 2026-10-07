interface TabsProps {
  tabs: string[];
  onChange: (tab: string) => void;
}

export function Tabs({ tabs, onChange }: TabsProps) {
  return (
    <div className="Tabs">
      {tabs.map(t => <button key={t} onClick={() => onChange(t)}>{t}</button>)}
    </div>
  );
}
