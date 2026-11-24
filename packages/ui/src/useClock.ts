import { useState, useEffect } from "react";

// ---------------------------------------------------------------------------
// useClock
//
// Returns a live 24-hour HH:MM:SS string updated every second.
// Uses manual zero-padding — no locale formatting.
// Cleans up the interval on unmount.
// ---------------------------------------------------------------------------

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatTime(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function useClock(): string {
  const [time, setTime] = useState(() => formatTime(new Date()));

  useEffect(() => {
    const id = setInterval(() => {
      setTime(formatTime(new Date()));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  return time;
}
