import { useDispatch, useSelector, useStore } from 'react-redux';
import type { AppDispatch, AppStore, RootState } from './index';

/**
 * Typed Redux hooks.
 *
 * Always use these instead of the untyped originals: `useSelector` without the
 * `RootState` binding infers `unknown`, which pushes an `as` cast into every
 * component that reads state.
 */
export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
export const useAppStore = useStore.withTypes<AppStore>();

/** Filter slice plus the query args every analytics hook needs. */
export function useFilterArgs() {
  return useAppSelector((state) => {
    const f = state.filters;
    return {
      from: f.from,
      to: f.to,
      granularity: f.granularity,
      compare: f.compare,
      region: f.region,
      country: f.country,
      device: f.device,
      organizationId: f.organizationId,
    };
  });
}

export function useCurrentUser() {
  return useAppSelector((state) => state.auth.user);
}

export function useResolvedTheme() {
  return useAppSelector((state) => state.ui.resolvedTheme);
}
