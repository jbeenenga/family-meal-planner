export function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <span class="stepper" role="group" aria-label={label}>
      <button class="btn btn--small" aria-label={`${label} weniger`} onClick={() => onChange(Math.max(0, value - 1))}>−</button>
      <output aria-label={label}>{value}</output>
      <button class="btn btn--small" aria-label={`${label} mehr`} onClick={() => onChange(Math.min(30, value + 1))}>+</button>
    </span>
  );
}
