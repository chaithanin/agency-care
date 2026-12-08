import { useEffect, useState } from 'react';
import { TextField, type TextFieldProps } from '@mui/material';

const whole = (d: string) => d >= '2000' && d < '2100';

/** A day to filter by. While a year is typed the box holds year 2, then 20, then 202: only a whole one is used. */
export default function DayField({ value, onDay, ...rest }: { value: string; onDay: (d: string) => void } & Omit<TextFieldProps, 'value' | 'onChange' | 'type'>) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <TextField {...rest} type="date" value={v} InputLabelProps={{ shrink: true }} onBlur={() => setV(value)}
      onChange={(e) => { const d = e.target.value; setV(d); if (d !== value && (!d || whole(d))) onDay(d); }} />
  );
}
