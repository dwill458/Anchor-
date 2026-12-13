import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { ChartProposal } from '@/services/v2/chartV2Api';
import type { DraftWaypoint } from '@/components/v2/chart/ChartRouteEditor';

export type ChartCreationDraft = {
  anchorId: string;
  phase: 'ask' | 'review';
  startingContext: string;
  actualStartingPoint: string;
  proposal: ChartProposal | null;
  draft: DraftWaypoint[];
  oneMove: string;
  destination: string;
  needsNaming: boolean;
  revised: boolean;
  updatedAt: number;
};

type ChartCreationDraftState = {
  drafts: Record<string, ChartCreationDraft>;
  saveDraft: (draft: ChartCreationDraft) => void;
  clearDraft: (anchorId: string) => void;
};

export const useChartCreationDraftStore = create<ChartCreationDraftState>()(
  persist(
    (set) => ({
      drafts: {},
      saveDraft: (draft) =>
        set((state) => ({
          drafts: { ...state.drafts, [draft.anchorId]: draft },
        })),
      clearDraft: (anchorId) =>
        set((state) => {
          if (!state.drafts[anchorId]) return state;
          const next = { ...state.drafts };
          delete next[anchorId];
          return { drafts: next };
        }),
    }),
    {
      name: 'anchor-v2-chart-creation-drafts',
      storage: createJSONStorage(() => AsyncStorage),
    },
  ),
);
