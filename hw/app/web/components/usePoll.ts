"use client";
/**
 * usePoll · ดึง JSON ซ้ำทุก intervalMs (ไม่ซ้อนกัน: รอคำขอก่อนหน้าจบก่อน)
 *   401 → ไปหน้า /login · ข้อผิดพลาดอื่นเก็บไว้ใน error แล้วลองต่อรอบถัดไป
 */
import { useCallback, useEffect, useRef, useState } from "react";

export function usePoll<T>(url: string, initial: T, intervalMs = 1000) {
  const [data, setData] = useState<T>(initial);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const urlRef = useRef(url);
  const kick = useRef<() => void>(() => {});

  // url เปลี่ยน (เช่น เปลี่ยนวันที่ของรายงาน) → ดึงใหม่ทันที
  useEffect(() => {
    if (urlRef.current !== url) {
      urlRef.current = url;
      kick.current();
    }
  }, [url]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let again = false;

    const run = async () => {
      if (!alive) return;
      if (inFlight) {
        again = true;
        return;
      }
      inFlight = true;
      if (timer) clearTimeout(timer);
      const started = Date.now();
      const target = urlRef.current;
      try {
        const res = await fetch(target, { cache: "no-store", headers: { accept: "application/json" } });
        if (res.status === 401) {
          window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = (await res.json()) as T;
        // ถ้า url เปลี่ยนระหว่างรอ ทิ้งผลเก่า
        if (alive && target === urlRef.current) {
          setData(j);
          setError(null);
          setUpdatedAt(Date.now());
        }
      } catch (e) {
        if (alive) setError((e as Error).message || "โหลดข้อมูลไม่สำเร็จ");
      } finally {
        inFlight = false;
        if (alive) {
          if (again) {
            again = false;
            void run();
          } else {
            timer = setTimeout(run, Math.max(50, intervalMs - (Date.now() - started)));
          }
        }
      }
    };

    kick.current = () => void run();
    timer = setTimeout(run, intervalMs);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [intervalMs]);

  /** ดึงใหม่ทันที (เช่น หลังแก้ผลหรือเปลี่ยนวันที่) */
  const refresh = useCallback(() => kick.current(), []);

  return { data, setData, error, updatedAt, refresh };
}
