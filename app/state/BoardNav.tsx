"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

// 작업대 시트의 "조각 더하기" 서랍을 바깥(입력창의 조합 버튼 등)에서 연다.
type BenchUi = {
  drawerTick: number;
  openDrawer: () => void;
};

const BenchUiCtx = createContext<BenchUi | null>(null);

export function BenchUiProvider({ children }: { children: ReactNode }) {
  const [drawerTick, setDrawerTick] = useState(0);
  const openDrawer = useCallback(() => setDrawerTick((t) => t + 1), []);
  const value = useMemo(() => ({ drawerTick, openDrawer }), [drawerTick, openDrawer]);
  return <BenchUiCtx.Provider value={value}>{children}</BenchUiCtx.Provider>;
}

export function useBenchUi(): BenchUi {
  return useContext(BenchUiCtx) ?? { drawerTick: 0, openDrawer: () => {} };
}
