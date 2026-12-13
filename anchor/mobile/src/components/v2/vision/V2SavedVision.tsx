import { useCelebrationActive } from '@/hooks/v2/teaching/useCelebrationActive';
import type { ViewInstance, ScrollViewInstance } from 'react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMilestonePresentationHold } from '@/hooks/v2/milestones/useMilestonePresentationHold';
import { Alert, Animated, Easing, Image, StatusBar, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
// Gesture Handler's ScrollView takes part in gesture arbitration, so a lifted photo keeps the touch on Android.
import { ScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronRight, ChevronDown, Eye, MoreHorizontal, PanelsTopLeft, Plus } from 'lucide-react-native';
import { VISION_LAYOUT_NAMES, VisionLayoutSheet } from './VisionLayoutSheet';
// DEFERRED (E4): the floating Begin dock hook; the persistent bottom dock below replaces it.
// import { useVisionBeginDock } from './useVisionBeginDock';
import type { ViewInstance as DockViewInstance } from 'react-native';
import { VISION_BOARD_LAYOUTS, type VisionBoardLayout, type VisionNoteLayoutPositions } from '@/adapters/v2/vision';
import type { VisionMutationFeedback } from '@/hooks/v2/vision/visionMutationQueue';
import type { VisionFocal } from './visionPhotoFocus';
import { VisionChartLink } from './VisionChartLink';
import { VisionIntentionHeading } from './VisionIntentionHeading';
import { truncateVisionText } from './visionDetailText';
import { V2Button } from '@/components/v2';
import { colors, radii, spacing, typography } from '@/theme/v2';
import { useV2ReduceMotion, v2Haptics } from '@/hooks/v2';
import type { V2VisionTile } from '@/adapters/v2/vision';
import type { VisionNote, VisionNotePresentation } from '@/adapters/v2/vision';
import type { ChartSummary } from '@/adapters/v2/chart/chartV2Model';
import { VISION_GOLD, VISION_SERIF_ITALIC } from './VisionPaperChrome';
import { VisionHeaderRow, VisionStatusBarScrim, type VisionAnchorArt } from './VisionChrome';
import { VISION_DESCRIPTION_MAX_CHARS, VISION_DESCRIPTION_MIN_CHARS, visionDetailHint } from './visionGuidance';
import { detailBoardSizeForWidth } from './board/visionBoardLayouts';
import { useVisionPresentation } from '@/hooks/v2/vision/useVisionPresentation';
import { VisionBoard, type VisionBoardArrangement } from './board/VisionBoard';
import { VisionPaperSurface } from './material/VisionPaperSurface';
import { VisionPhotoCaptionEditor } from './board/VisionPhotoCaptionEditor';
import { orderTiles, toSceneOrders } from './board/visionBoardReorder';
import { VisionArrivalDestination, useVisionImageArrival } from './VisionImageArrival';
import { VisionAddSheet, type VisionAddChoice } from './VisionAddSheet';
import { visionCeremonyCopy } from './ceremony/visionCeremonyCopy';
import { useAuthStore } from '@/stores/authStore';
import { useTeachingFocus } from '@/hooks/v2/teaching/useTeachingFocus';
import { useTeachingQueue } from '@/hooks/v2/teaching/useTeachingQueue';
import { beginGuidanceAction } from '@/hooks/v2/guidance/guidanceActions';
import { discoverGuidance } from '@/hooks/v2/guidance/guidanceRuntime';
import { visionTeachingBeats } from '@/hooks/v2/teaching/visionTeaching';
import { InlineTeaching } from '@/components/v2/teaching/InlineTeaching';
import { moveToSlot, swapScenes } from './board/visionBoardSlots';
import { ScreenTeaching } from '@/components/v2/teaching/ScreenTeaching';
import { measureTeachingTarget, scrollToTarget, type TeachingRect } from '@/components/v2/teaching/scrollToTarget';

export type VisionShareBoard = {
  tiles: V2VisionTile[];
  layout: VisionBoardLayout;
  width: number;
};

type Props = {
  boardLayout?: VisionBoardLayout;
  onUpdateBoardLayout?: (layout: VisionBoardLayout) => Promise<boolean>;
  onSaveSlots?: (slots: Array<{sceneId:string;slotIndex:number}>) => Promise<boolean>;
  mutationFeedback?: VisionMutationFeedback;
  onRetrySave?: () => void;

  justAdded?: 'create' | 'add';
  arrivingNoteId?: string;
  arrivingSceneId?: string | null;
  /** Opens the add flow. With a target, the new image goes to that exact board position. */
  onAddImage?: (target?: { slot: number; prompt?: string }) => void;
  /** The Vision's id. With it the board keeps each image in its own position and remembers how each is framed. */
  visionId?: string | null;
  /** Pushes a position or framing change to the server. */
  onSyncPresentation?: (sceneId: string, patch: { slotIndex?: number | null; focal?: { x: number; y: number } | null }) => Promise<boolean> | void;
  anchorIntention: string;
  anchorCategory?: string | null;
  anchorImageUrl?: string | null;
  anchorArt?: VisionAnchorArt | null;
  initialEdit?: boolean;
  description: string;
  annotation?: string;
  onUpdateAnnotation?: (annotation: string) => Promise<boolean>;
  tiles: V2VisionTile[];
  notes?: readonly VisionNote[];
  onNotePresentationChange?: (id: string, presentation: VisionNotePresentation, layoutPositions?: VisionNoteLayoutPositions) => Promise<boolean>;
  onNoteEdit?: (id: string) => void;
  onNoteDelete?: (id: string) => void;
  onUpdateSceneCaption?: (sceneId: string, caption: string | null) => Promise<boolean>;
  error?: string | null;
  onBack: () => void;
  onShare?: (board: VisionShareBoard) => void;
  onVisualize: (frame?: { x: number; y: number; width: number; height: number; sceneWidth?: number; sceneHeight?: number }) => void;
  visualizeReady?: boolean;
  preparationIssue?: string | null;
  onRetryVisualize?: () => void;
  onUseAvailableImages?: () => void;
  onChart: () => void;
  /** Real Chart state for this Anchor; null when there is no route. */
  chartSummary?: ChartSummary | null;
  onUpdateDescription: (description: string) => Promise<boolean>;
  onReorder: (sceneOrders: Array<{ id: string; sortOrder: number }>) => Promise<boolean>;
  onRemove: (sceneId: string) => Promise<boolean>;
  /** Starts adding a photo the person chooses or takes; it is previewed before anything is saved. */
  onAddPhoto: (source: 'library' | 'camera') => void;
  /** Opens "Add to your Vision": describe a scene and choose a generated image. */
  onAddGenerate: () => void;
  /** Swaps one photo for one of the person's own, in the same place on the board. */
  onReplace: (sceneId: string) => Promise<void>;
  /** Opens image generation to choose a new image for this place on the board. */
  onRegenerate: (sceneId: string) => void;
  canGenerateMore: boolean;
  onArchive: () => Promise<boolean>;
  /** Scene ids on the board before images were added elsewhere; the board recomposes from them. */
  arrivedFrom?: string[] | null;
  testID?: string;
  teachingEnabled?: boolean;
  teachingBlocked?: boolean;
};

const PAGE_GUTTER = spacing[5];
/** Fixed seed: the Vision screen always lies on the same sheet of paper. */
const VISION_SCREEN_PAPER_SEED = 7;
/** The board runs nearly edge to edge: it is the hero. */
const BOARD_GUTTER = spacing[3];
/** Lets the screen transition finish before the board makes room for new images. */
const ARRIVAL_RECOMPOSE_DELAY_MS = 450;

export function V2SavedVision({
  boardLayout, onUpdateBoardLayout, onSaveSlots, mutationFeedback, onRetrySave, chartSummary = null, visualizeReady = true, preparationIssue, onRetryVisualize, onUseAvailableImages,
  anchorIntention, anchorCategory, anchorImageUrl, anchorArt, description, annotation = '', onUpdateAnnotation, onUpdateSceneCaption, tiles, notes = [], onNotePresentationChange, onNoteEdit, onNoteDelete, error, initialEdit = false,
  onBack, onShare, onVisualize, onChart, onUpdateDescription, onReorder, onRemove,
  onAddPhoto, onAddGenerate, onAddImage, visionId, onSyncPresentation, justAdded, arrivingSceneId, arrivingNoteId, onReplace, onRegenerate, canGenerateMore, onArchive, arrivedFrom = null, testID = 'v2-vision-screen', teachingEnabled = false, teachingBlocked = false,
}: Props) {
  const canvasRef = useRef<ViewInstance>(null);
  const canvasCapture = useRef<(() => { x: number; y: number; width: number; height: number; sceneWidth?: number; sceneHeight?: number }) | null>(null);
  const canvasBounds = useRef<{ x: number; y: number; width: number; height: number } | undefined>(undefined);
  const measureCanvas = () => canvasRef.current?.measureInWindow?.((x, y, width, height) => {
    if (width > 0 && height > 0) canvasBounds.current = { x, y, width, height };
  });
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduceMotion = useV2ReduceMotion();
  const boardWidth = width - BOARD_GUTTER * 2;
  const [expanded, setExpanded] = useState(false);
  const preview = useMemo(() => truncateVisionText(description), [description]);
  const truncated = preview !== description;
  const [annotationDraft, setAnnotationDraft] = useState(annotation);
  const [manageImages, setManageImages] = useState(false);
  const [captionSceneId, setCaptionSceneId] = useState<string | null>(null);
  const [captionDrafts,setCaptionDrafts]=useState<Record<string,string|null>>({});
  const captionSaveVersions = useRef(new Map<string, number>());
  const [mode, setMode] = useState<'view' | 'edit'>(initialEdit ? 'edit' : 'view');
  const [draft, setDraft] = useState(description);
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [nativeAlertOpen, setNativeAlertOpen] = useState(false);
  const [layoutSheetOpen,setLayoutSheetOpen]=useState(false);
  const [previewLayout,setPreviewLayout]=useState<VisionBoardLayout|null>(null);
  const [boardInteracting,setBoardInteracting]=useState(false);
  const [focusLocked,setFocusLocked]=useState(false);
  const [localSlots,setLocalSlots]=useState<(string|null)[]|null>(null);
  const [localFocals,setLocalFocals]=useState<Record<string,VisionFocal|null>>({});
  const [boardIdle, setBoardIdle] = useState(false);
  const [teachingScrolling, setTeachingScrolling] = useState(false);
  const teachingFocus = useTeachingFocus();
  const celebrationActive = useCelebrationActive();
  const teachingAccountId = useAuthStore(state => state.user?.id ?? null);
  const imageArrival = useVisionImageArrival();
  const contextualBlocked=mode!=='view'||boardInteracting||dragging||busy||layoutSheetOpen||menuOpen||addSheetOpen||nativeAlertOpen||Boolean(captionSceneId)||manageImages||Boolean(teachingBlocked);
  // DEFERRED (E4): const dock=useVisionBeginDock({blocked:contextualBlocked,dockHeight:insets.bottom+12+52+8,
  //   newBoard:Boolean(justAdded),landed:!imageArrival?.url&&!imageArrival?.setActive});
  // One persistent bottom dock (E1). It steps away while a photo is focused, while arranging or dragging, and in edit mode.
  const dockViewportRef=useRef<DockViewInstance>(null),dockBoardRef=useRef<DockViewInstance>(null),dockButtonRef=useRef<DockViewInstance>(null);
  const dockVisible=mode==='view'&&!boardInteracting&&!dragging;
  const dock=useMemo(()=>({viewportRef:dockViewportRef,boardRef:dockBoardRef,buttonRef:dockButtonRef,measure:()=>undefined,
    onScroll:(_y:number)=>undefined,visible:dockVisible,overBoard:false}),[dockVisible]);
  void contextualBlocked; void imageArrival;
  // Over the photos the floating button turns to dark glass so the board stays the hero; clear of them it is solid ink.
  const dockGlass=useRef(new Animated.Value(0)).current;
  useEffect(()=>{Animated.timing(dockGlass,{toValue:dock.overBoard?1:0,duration:reduceMotion?0:220,easing:Easing.out(Easing.quad),useNativeDriver:false}).start();},[dock.overBoard,dockGlass,reduceMotion]);
  const dockBackground=dockGlass.interpolate({inputRange:[0,1],outputRange:['rgba(17,28,35,1)','rgba(17,28,35,0.46)']});
  const dockBorder=dockGlass.interpolate({inputRange:[0,1],outputRange:['rgba(251,249,244,0)','rgba(251,249,244,0.45)']});
  const beginVisualize=()=>{
    const begin=(bounds=canvasBounds.current)=>{const projection=canvasCapture.current?.();onVisualize(bounds&&projection?{...projection,x:bounds.x+projection.x,y:bounds.y+projection.y}:bounds);};
    if(canvasRef.current?.measureInWindow)canvasRef.current.measureInWindow((x,y,width,height)=>begin({x,y,width,height}));else begin();
  };
  const closeLayout=()=>{if(!busy){setLayoutSheetOpen(false);setPreviewLayout(null);}};
  const applyLayout=async(layout:VisionBoardLayout)=>{
    if(!onUpdateBoardLayout||busy)return;
    if(layout===(boardLayout??'CLASSIC')){closeLayout();return;}
    setBusy(true);
    try{const saved=await onUpdateBoardLayout(layout);if(!saved)setNotice("Couldn't save that layout. Your board is back as it was.");}
    catch{setNotice("Couldn't save that layout. Try again.");}
    finally{setPreviewLayout(null);setLayoutSheetOpen(false);setBusy(false);}
  };
  // The dock's layout button cycles Classic → Editorial → Scrapbook in place. Each tap shows the next layout at once;
  // the choice is saved once the taps stop, so stepping through the three is one save, not three.
  const [layoutName,setLayoutName]=useState<string|null>(null);
  const layoutSave=useRef<{timer:ReturnType<typeof setTimeout>;layout:VisionBoardLayout}|null>(null);
  const layoutNameTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const saveCycledLayout=async(layout:VisionBoardLayout)=>{
    layoutSave.current=null;
    if(!onUpdateBoardLayout||layout===(boardLayout??'CLASSIC')){setPreviewLayout(null);return;}
    setBusy(true);
    try{const saved=await onUpdateBoardLayout(layout);if(!saved)setNotice("Couldn't save that layout. Your board is back as it was.");}
    catch{setNotice("Couldn't save that layout. Try again.");}
    finally{if(!layoutSave.current)setPreviewLayout(null);setBusy(false);}
  };
  const cycleLayout=()=>{
    if(!onUpdateBoardLayout||busy)return;
    const current=previewLayout??boardLayout??'CLASSIC';
    const next=VISION_BOARD_LAYOUTS[(VISION_BOARD_LAYOUTS.indexOf(current)+1)%VISION_BOARD_LAYOUTS.length];
    v2Haptics.selection();
    setPreviewLayout(next);
    setLayoutName(VISION_LAYOUT_NAMES[next]);
    if(layoutNameTimer.current)clearTimeout(layoutNameTimer.current);
    layoutNameTimer.current=setTimeout(()=>setLayoutName(null),1400);
    if(layoutSave.current)clearTimeout(layoutSave.current.timer);
    layoutSave.current={layout:next,timer:setTimeout(()=>{void saveCycledLayout(next);},700)};
  };
  // Leaving before the save fires still keeps the layout the person landed on.
  const flushLayoutSave=useRef<()=>void>(()=>undefined);
  flushLayoutSave.current=()=>{const pending=layoutSave.current;if(!pending)return;clearTimeout(pending.timer);layoutSave.current=null;
    if(onUpdateBoardLayout&&pending.layout!==(boardLayout??'CLASSIC'))void onUpdateBoardLayout(pending.layout);};
  useEffect(()=>()=>{flushLayoutSave.current();if(layoutNameTimer.current)clearTimeout(layoutNameTimer.current);},[]);
  useMilestonePresentationHold(teachingFocus.isFocused && (mode === 'edit' || manageImages || Boolean(captionSceneId) || menuOpen || busy || dragging || addSheetOpen || nativeAlertOpen || (teachingEnabled && !boardIdle) || Boolean(imageArrival?.setActive)));
  const teachingTarget = useRef<((sceneId: string | null) => Promise<TeachingRect | null>) | null>(null);
  const teachingScrollRef = useRef<ScrollViewInstance>(null);
  const teachingScrollMetrics = useRef({ y: 0, content: 0, viewport: 0 });
  const [pinnedBelow,setPinnedBelow]=useState<string|null>(null);
  const shownArrivals=useRef(new Set<string>());
  useEffect(()=>{
    const id=arrivingNoteId;
    if(!id||!boardIdle||boardInteracting||mode!=='view'||shownArrivals.current.has(id))return;
    const timer=setTimeout(()=>{void teachingTarget.current?.(id).then(rect=>{
      if(!rect)return;
      dock.viewportRef.current?.measureInWindow?.((_x,top,_w,height)=>{
        shownArrivals.current.add(id);
        if(rect.y>top+height-70)setPinnedBelow(id);
      });
    });},700);
    return()=>clearTimeout(timer);
  },[arrivingNoteId,boardIdle,boardInteracting,mode,dock.viewportRef]);
  const revealPinned=async()=>{
    if(!pinnedBelow)return;
    const rect=await teachingTarget.current?.(pinnedBelow);
    if(!rect)return;
    dock.viewportRef.current?.measureInWindow?.((_x,top)=>{
      const metrics=teachingScrollMetrics.current;
      teachingScrollRef.current?.scrollTo({y:Math.max(0,Math.min(metrics.content-metrics.viewport,metrics.y+rect.y-top-80)),animated:!reduceMotion});
      setPinnedBelow(null);
    });
  };
  const teachingControlledScroll = useRef(false);
  // Board edits show at once; the server catches up behind them.
  const [localOrder, setLocalOrder] = useState<string[] | null>(null);
  const [pendingRemovals, setPendingRemovals] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => { setDraft(description); }, [description]);
  useEffect(() => { setAnnotationDraft(annotation); }, [annotation]);
  useEffect(() => { setExpanded(false); }, [description]);
  useEffect(() => {
    // The server has caught up with a local order, or the Vision changed underneath it.
    if (localOrder && tiles.map(tile => tile.sceneId).join('|') === localOrder.join('|')) setLocalOrder(null);
    if (pendingRemovals.size && [...pendingRemovals].some(id => !tiles.some(tile => tile.sceneId === id))) {
      setPendingRemovals(previous => new Set([...previous].filter(id => tiles.some(tile => tile.sceneId === id))));
    }
  }, [localOrder, pendingRemovals, tiles]);

  // A replacement keeps the old photo on the board until the new one exists,
  // then lays the new one into the same place: the board never recounts.
  const [replaceTarget, setReplaceTarget] = useState<{ oldId: string; index: number; knownIds: string[] } | null>(null);
  // Arriving back from image generation, the board starts as it was and then recomposes.
  const [arrivalSettled, setArrivalSettled] = useState(Boolean(arrivingSceneId) || !arrivedFrom?.length);
  useEffect(() => {
    if (arrivalSettled) return;
    const timer = setTimeout(() => setArrivalSettled(true), ARRIVAL_RECOMPOSE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [arrivalSettled]);

  const boardTiles = useMemo(() => {
    let list = orderTiles(tiles.filter(tile => !pendingRemovals.has(tile.sceneId)).map(tile=>tile.sceneId in captionDrafts?{...tile,caption:captionDrafts[tile.sceneId]}:tile), localOrder);
    if (!arrivalSettled && arrivedFrom?.length) {
      const before = list.filter(tile => arrivedFrom.includes(tile.sceneId));
      if (before.length) list = before;
    }
    if (replaceTarget) {
      const incoming = list.find(tile => !replaceTarget.knownIds.includes(tile.sceneId));
      if (incoming) {
        list = list.filter(tile => tile.sceneId !== replaceTarget.oldId && tile.sceneId !== incoming.sceneId);
        list.splice(Math.min(replaceTarget.index, list.length), 0, incoming);
      }
    }
    return list;
  }, [arrivalSettled, arrivedFrom, localOrder, pendingRemovals, replaceTarget, tiles,captionDrafts]);
  const [handledPhoto, setHandledPhoto] = useState<string | null>(null);
  const pendingPhoto = arrivingSceneId && arrivingSceneId !== handledPhoto ? arrivingSceneId : null;
  const photoOnBoard = boardTiles.some(tile => tile.sceneId === pendingPhoto);
  const flightActive = Boolean(imageArrival?.url || imageArrival?.setActive);
  useEffect(() => {
    if (!pendingPhoto || !photoOnBoard || !boardIdle || flightActive || contextualBlocked) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout>;
    const reveal = async () => {
      const [photo, viewport] = await Promise.all([
        teachingTarget.current?.(pendingPhoto), measureTeachingTarget(dockViewportRef.current),
      ]);
      if (cancelled) return;
      const metrics = teachingScrollMetrics.current;
      if (!photo || !viewport || !metrics.viewport || !metrics.content || !teachingScrollRef.current) {
        retry = setTimeout(() => { void reveal(); }, 120);
        return;
      }
      const top = viewport.y + insets.top + 12;
      const bottom = viewport.y + metrics.viewport - insets.bottom - 78;
      if (photo.y < top || photo.y + photo.height > bottom) {
        const centerOffset = photo.y + photo.height / 2 - (top + bottom) / 2;
        const y = Math.max(0, Math.min(metrics.content - metrics.viewport, metrics.y + centerOffset));
        teachingScrollRef.current.scrollTo({ y, animated: !reduceMotion });
      }
      setHandledPhoto(pendingPhoto);
    };
    void reveal();
    return () => { cancelled = true; clearTimeout(retry); };
  }, [pendingPhoto, photoOnBoard, boardIdle, flightActive, contextualBlocked, insets.top, insets.bottom, reduceMotion]);
  const visionTeachingBlocked = Boolean(pendingPhoto) || celebrationActive || layoutSheetOpen || boardInteracting || !teachingEnabled || teachingBlocked || teachingFocus.transitioning ||
    !arrivalSettled || Boolean(imageArrival?.url) || !boardIdle || dragging || busy || menuOpen || addSheetOpen ||
    nativeAlertOpen || mode !== 'view' || manageImages || teachingScrolling;
  useEffect(() => {
    if (teachingEnabled && boardTiles.length >= 2 && !visionTeachingBlocked) discoverGuidance(teachingAccountId ?? 'guest', 'vision.first_photo');
  }, [teachingEnabled, boardTiles.length, visionTeachingBlocked, teachingAccountId]);
  const teachingQueue = useTeachingQueue({ screenId: 'vision', accountId: teachingAccountId, contextKey: visionId ?? undefined,
    eligible: visionTeachingBeats(boardTiles.length), cap: 2, blocked: visionTeachingBlocked, isFocused: teachingFocus.isFocused });
  const saveText = async () => {
    if (draft.trim().length < VISION_DESCRIPTION_MIN_CHARS || busy) { setNotice(`Describe your Vision in at least ${VISION_DESCRIPTION_MIN_CHARS} characters.`); return; }
    setBusy(true);
    const captionSaved = !onUpdateAnnotation || annotationDraft.trim() === annotation || await onUpdateAnnotation(annotationDraft.trim());
    const success = captionSaved && await onUpdateDescription(draft.trim());
    setBusy(false);
    if (success) { setNotice(null); setMode('view'); }
    else setNotice('Vision could not be updated. Please try again.');
  };

  // The saved arrangement: which of the board's eight positions each image sits in, and how each is framed.
  const presentation = useVisionPresentation(visionId, boardTiles);
  const arrangement = useMemo<VisionBoardArrangement | undefined>(() => visionId ? {
    slotMap: localSlots ?? presentation.slotMap,
    focals: Object.fromEntries(Object.entries({...presentation.focals,...localFocals}).filter((entry):entry is [string,VisionFocal]=>entry[1]!==null)),
    onArrange: map => {
      if(onSaveSlots){
        // Local first: the arrangement is kept on this device immediately and never rolled back by a server failure.
        presentation.commitSlotMap(map);
        presentation.setUnsynced(true);
        void onSaveSlots(map.flatMap((sceneId,slotIndex)=>sceneId?[{sceneId,slotIndex}]:[])).then(success=>{
          if(success)presentation.setUnsynced(false);else setNotice("Saved on this device. It will sync when the server is reachable.");
        }).catch(()=>setNotice("Saved on this device. It will sync when the server is reachable."));
      }else{
        presentation.commitSlotMap(map);
        map.forEach((id,slot)=>{if(id&&presentation.slotMap[slot]!==id)onSyncPresentation?.(id,{slotIndex:slot});});
        reorderRef.current(map.filter((id):id is string=>Boolean(id)));
      }
    },
    onFocalChange:(sceneId,focal)=>{
      setLocalFocals(previous=>({...previous,[sceneId]:focal}));
      const saved=onSyncPresentation?.(sceneId,{focal});
      void Promise.resolve(saved).then(success=>{if(success!==false)presentation.setFocal(sceneId,focal);else setNotice("Couldn't save that crop. It's back as it was.");})
        .catch(()=>setNotice("Couldn't save that crop. It's back as it was.")).finally(()=>setLocalFocals(previous=>{const next={...previous};delete next[sceneId];return next;}));
    },
  } : undefined,[visionId,localSlots,localFocals,presentation.slotMap,presentation.focals,presentation.commitSlotMap,presentation.setUnsynced,presentation.setFocal,onSaveSlots,onSyncPresentation]);
  const reorderRef = useRef<(sceneIds: string[]) => void>(() => undefined);

  const reorder = useCallback((sceneIds: string[]) => {
    const full = [...sceneIds, ...boardTiles.map(tile => tile.sceneId).filter(id => !sceneIds.includes(id))];
    // An arrangement that leaves the saved order as it is needs no round trip.
    if (full.join('|') === boardTiles.map(tile => tile.sceneId).join('|')) { setNotice(null); return; }
    const confirmGuidance = beginGuidanceAction(teachingAccountId ?? 'guest', 'vision.lead_image', 'target:reorder');
    const previous = localOrder;
    setLocalOrder(sceneIds);
    setNotice(null);
    void onReorder(toSceneOrders([...sceneIds, ...boardTiles.map(tile => tile.sceneId).filter(id => !sceneIds.includes(id))])).then(success => {
      confirmGuidance(success);
      if (success) { discoverGuidance(teachingAccountId ?? 'guest', 'vision.lead_image'); return; }
      setLocalOrder(previous);
      setNotice('Image order could not be saved.');
    });
  }, [boardTiles, localOrder, onReorder, teachingAccountId]);

  reorderRef.current = reorder;
  const leadId = arrangement?.slotMap.find(Boolean) ?? boardTiles[0]?.sceneId;
  const getTeachingPhotoRect = useCallback(async () => {
    teachingControlledScroll.current = true;
    try {
      if (!arrivingSceneId) await scrollToTarget(canvasRef, teachingScrollRef, () => ({ y: teachingScrollMetrics.current.y, max: Math.max(0, teachingScrollMetrics.current.content - teachingScrollMetrics.current.viewport), viewportTop: 0 }), reduceMotion);
      const sceneId = leadId ?? null;
      return await teachingTarget.current?.(sceneId) ?? null;
    } finally { teachingControlledScroll.current = false; }
  }, [arrivingSceneId, leadId, reduceMotion]);
  const makeLead = (sceneId: string) => {
    if (sceneId === leadId) return;
    if (arrangement && arrangement.slotMap.includes(sceneId)) {
      const move = moveToSlot(arrangement.slotMap, sceneId, 0);
      if (move.kind === 'moved') arrangement.onArrange(move.map);
      if (move.kind === 'occupied') arrangement.onArrange(swapScenes(arrangement.slotMap, sceneId, move.occupant));
      return;
    }
    reorder([sceneId, ...boardTiles.filter(tile => tile.sceneId !== sceneId).map(tile => tile.sceneId)]);
  };
  const leadTip = teachingQueue.ready && teachingQueue.steps[0] === 'vision.second';

  const remove = useCallback((sceneId: string) => {
    if (boardTiles.length <= 1) {
      Alert.alert('Keep one image', 'Your Vision needs at least one image. Add another image before removing this one.');
      return;
    }
    setNativeAlertOpen(true);
    Alert.alert('Remove image?', 'This image will be removed from your Vision.', [
      { text: 'Cancel', style: 'cancel', onPress: () => setNativeAlertOpen(false) },
      { text: 'Remove', style: 'destructive', onPress: () => {
        setNativeAlertOpen(false);
        setNotice(null);
        setPendingRemovals(previous => new Set(previous).add(sceneId));
        void onRemove(sceneId).then(success => {
          if (success) return;
          setPendingRemovals(previous => new Set([...previous].filter(id => id !== sceneId)));
          setNotice('Image could not be removed.');
        });
      } },
    ], { onDismiss: () => setNativeAlertOpen(false) });
  }, [boardTiles.length, onRemove]);

  const replace = useCallback((sceneId: string) => {
    setReplaceTarget({
      oldId: sceneId,
      index: boardTiles.findIndex(tile => tile.sceneId === sceneId),
      knownIds: tiles.map(tile => tile.sceneId),
    });
    setBusy(true);
    setNotice(null);
    void onReplace(sceneId).finally(() => { setBusy(false); setReplaceTarget(null); });
  }, [boardTiles, onReplace, tiles]);

  const addImage = useCallback((target?: { slot: number }) => (onAddImage ? onAddImage(target) : onAddGenerate()), [onAddImage, onAddGenerate]);
  // Add opens the existing Ask entrance so note entry sits alongside the image paths.
  const closeAddSheet = useCallback(() => setAddSheetOpen(false), []);
  const chooseAdd = useCallback((choice: VisionAddChoice) => {
    if (choice === 'generate') onAddGenerate();
    else onAddPhoto(choice);
  }, [onAddGenerate, onAddPhoto]);

  const archive = () => {
    setMenuOpen(false);
    setNativeAlertOpen(true);
    Alert.alert('Archive Vision?', 'Your Vision and images will be kept in your account but removed from this Anchor.', [
      { text: 'Cancel', style: 'cancel', onPress: () => setNativeAlertOpen(false) },
      { text: 'Archive', style: 'destructive', onPress: () => {
        setNativeAlertOpen(false);
        setBusy(true);
        void onArchive().then(success => {
          if (!success) setNotice('Vision could not be archived.');
        }).finally(() => setBusy(false));
      } },
    ], { onDismiss: () => setNativeAlertOpen(false) });
  };

  const header = (
    <VisionHeaderRow title={mode === 'edit' ? 'Edit Vision' : 'Vision'} serifTitle
      tone="dark" onBack={mode === 'view' ? onBack : () => { setMode('view'); setNotice(null); setDraft(description); setAnnotationDraft(annotation); }}
      utility={mode === 'view' ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Vision options" hitSlop={8} onPress={() => setMenuOpen(value => !value)} style={styles.menuButton}>
          <MoreHorizontal size={22} color={colors.text.primary} />
        </Pressable>
      ) : undefined} />
  );

  // The whole Vision screen sits on one continuous sheet of archival paper: the board, the header and the
  // controls below it share it, so no rectangle or seam shows where the board ends.
  return (
    <VisionPaperSurface testID={testID} seed={VISION_SCREEN_PAPER_SEED} style={styles.root}>
      <View ref={dock.viewportRef} style={styles.flex} onLayout={dock.measure}><KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView ref={teachingScrollRef}
          onLayout={event => { teachingScrollMetrics.current.viewport = event.nativeEvent.layout.height; }}
          onContentSizeChange={(_width, height) => { teachingScrollMetrics.current.content = height; dock.measure(); }}
          onScroll={event => { teachingScrollMetrics.current.y = event.nativeEvent.contentOffset.y; dock.onScroll(event.nativeEvent.contentOffset.y); }} scrollEventThrottle={64}
          onScrollBeginDrag={() => { if (pendingPhoto) setHandledPhoto(pendingPhoto); setTeachingScrolling(true); }}
          onScrollEndDrag={() => { measureCanvas(); setTeachingScrolling(false); }}
          onMomentumScrollBegin={() => { if (!teachingControlledScroll.current) setTeachingScrolling(true); }}
          onMomentumScrollEnd={() => { measureCanvas(); setTeachingScrolling(false); }} scrollEnabled={!dragging&&!focusLocked} contentContainerStyle={{ paddingBottom: mode === 'view' ? 0 : insets.bottom + spacing[6] }}
          keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={{ paddingTop: insets.top }}>
            <StatusBar barStyle="dark-content" />
            <View style={styles.bandContent}>
              {header}
              <VisionIntentionHeading intention={anchorIntention} category={anchorCategory} align="left" />
            </View>
            {mode === 'view' ? (
              <View ref={dock.boardRef} collapsable={false} onLayout={dock.measure} style={styles.boardWrap}>
                {leadTip && <InlineTeaching beat="vision.second" light queue={teachingQueue} reveal={getTeachingPhotoRect} />}
                <View ref={canvasRef} collapsable={false} onLayout={measureCanvas}><VisionBoard
                  tiles={boardTiles}
                  leadSceneId={leadId ?? undefined}
                  showLeadLabel={leadTip}
                  onMakeLead={makeLead}
                  boardLayout={previewLayout??boardLayout}
                  onLayoutPress={onUpdateBoardLayout?()=>{setLayoutSheetOpen(true);setPreviewLayout(boardLayout??'CLASSIC');}:undefined}
                  onInteractionChange={setBoardInteracting}
                  onScrollLockChange={setFocusLocked}
                  notes={notes}
                  onNotePresentationChange={onNotePresentationChange}
                  onNoteEdit={onNoteEdit}
                  onNoteDelete={onNoteDelete}
                  onCaptionEdit={onUpdateSceneCaption ? setCaptionSceneId : undefined}
                  arrivingSceneId={arrivingSceneId}
                  arrivingNoteId={arrivingNoteId}
                  intention={anchorIntention}
                  annotation={annotation}
                  category={anchorCategory}
                  art={anchorArt}
                  width={boardWidth}
                  reduceMotion={reduceMotion}
                  busy={busy}
                  captureFrame={canvasCapture}
                  teachingTarget={teachingTarget}
                  onTeachingIdleChange={setBoardIdle}
                  canRegenerate={canGenerateMore}
                  onRegenerate={onRegenerate}
                  onRemove={remove}
                  onEditVision={() => setMode('edit')}
                  onReorder={reorder}
                  arrangement={arrangement}
                  onReplace={arrangement ? onReplace : undefined}
                  onAddImage={addImage}
                  controlsDocked
                  onDragActive={setDragging}
                /></View>
                <Text testID="vision-board-hint" style={styles.boardHint}>{BOARD_HINT}</Text>
              </View>
            ) : <View style={styles.bandTail} />}
          </View>

          <View style={styles.body}>
            {mode === 'edit' ? (
              <>
                <View pointerEvents="none" style={styles.sectionRule} />
                <Text style={styles.heading}>My Vision</Text>
                <TextInput testID="vision-edit-description" accessibilityLabel="Edit Vision description" multiline maxLength={VISION_DESCRIPTION_MAX_CHARS}
                  value={draft} onChangeText={setDraft} style={styles.textInput} textAlignVertical="top" />
                {onUpdateAnnotation ? <>
                  <Text style={styles.chartPosition}>Board caption (optional)</Text>
                  <TextInput accessibilityLabel="Board caption" maxLength={80} value={annotationDraft}
                    onChangeText={setAnnotationDraft} style={[styles.textInput, { minHeight: 48 }]} />
                </> : null}
                <View style={styles.meter}>
                  <Text style={styles.meterHint}>{visionDetailHint(draft) ?? ''}</Text>
                  <Text style={styles.counter}>{draft.length}/{VISION_DESCRIPTION_MAX_CHARS}</Text>
                </View>
                <V2Button size="large" disabled={busy || draft.trim().length < VISION_DESCRIPTION_MIN_CHARS} onPress={() => { void saveText(); }}>Save Vision</V2Button>
              </>
            ) : (
              <>
                {/* DEFERRED (E2): the "My Vision" heading and statement in view mode; edit mode keeps the description field.
                <Text style={styles.heading}>My Vision</Text>
                <Text testID="vision-statement" style={styles.description}>{expanded ? description : preview}</Text>
                {(truncated || expanded) ? <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
                  onPress={() => setExpanded(value => !value)} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4 }}>
                  <Text style={styles.disclosure}>{expanded ? 'Read less' : 'Read more'}</Text>
                  <ChevronDown size={14} color={colors.text.primary} style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }} />
                </Pressable> : null} */}
                {manageImages ? <View style={{ gap: spacing[3] }}>{boardTiles.map((tile, index) =>
                  <View key={tile.sceneId} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[3] }}>
                    <VisionArrivalDestination url={tile.imageUrl} style={{ width: 80, height: 72, backgroundColor: colors.grouped }}>
                      {tile.imageUrl ? <Image source={{ uri: tile.imageUrl }} resizeMode="cover" style={{ width: 80, height: 72 }} /> : null}
                    </VisionArrivalDestination>
                    <View style={{ flex: 1, gap: 6 }}>
                      <Text style={styles.chartPosition}>Image {index + 1} of {boardTiles.length}</Text>
                      {tile.caption?.trim() ? <Text testID={`vision-edit-caption-${tile.sceneId}`} numberOfLines={1} ellipsizeMode="tail"
                        style={{ fontFamily: VISION_SERIF_ITALIC, fontSize: 15, color: colors.text.primary }}>{tile.caption.trim()}</Text> : null}
                      {tile.sceneId === leadId ? <Text style={styles.chartLinkText}>Lead photo · Shown on Home</Text> :
                        <Pressable accessibilityRole="button" accessibilityLabel={`Make image ${index + 1} lead`}
                          style={{ minHeight: 44, justifyContent: 'center' }}
                          onPress={() => makeLead(tile.sceneId)}>
                          <Text style={styles.chartLinkText}>Make lead</Text>
                        </Pressable>}
                      <Pressable accessibilityRole="button" accessibilityLabel={`Manage image ${index + 1}`} onPress={() => Alert.alert('Vision image', undefined, [
                        // DEFERRED: Replace locks at Seal (decision Oct 2026); remove + add remains.
                        ...(canGenerateMore && tile.sourceType === 'AI_GENERATED' ? [{ text: 'Regenerate', onPress: () => onRegenerate(tile.sceneId) }] : []),
                        { text: 'Remove', style: 'destructive', onPress: () => remove(tile.sceneId) },
                        { text: 'Cancel', style: 'cancel' },
                      ])} style={{ minHeight: 44, justifyContent: 'center' }}>
                        <Text style={styles.chartLinkText}>Image options</Text>
                      </Pressable>
                    </View>
                  </View>)}</View> : null}
                {/* DEFERRED (E2): the just-added "Sit with it now" block; the dock's label carries it ("Sit with it now · Begin").
                {justAdded ? <View testID="vision-just-added" style={{ marginTop: 16, gap: 4 }}>
                  <Text style={styles.heading}>{visionCeremonyCopy.sit}</Text>
                  <Text style={styles.chartPosition}>{justAdded === 'create' ? visionCeremonyCopy.sitCreate : visionCeremonyCopy.sitAdd}</Text>
                </View> : null} */}
                {/* DEFERRED (E1): the inline Begin Visualize button; the bottom dock holds it.
                <View ref={dock.buttonRef} collapsable={false} onLayout={dock.measure}><V2Button size="large" accessibilityLabel="Begin Visualize" disabled={!visualizeReady} onPress={beginVisualize} style={styles.visualize}
                  iconLeft={<Eye size={18} color={colors.paper} />} iconRight={<ChevronRight size={18} color={colors.paper} />}>
                  <Text style={{ fontFamily: 'EBGaramond-Medium', fontSize: 18, fontWeight: 'normal' }}>Begin Visualize</Text>
                </V2Button></View> */}
                {!visualizeReady ? <Text accessibilityLiveRegion="polite" style={styles.chartPosition}>{preparationIssue ?? 'Preparing your Vision…'}</Text> : null}
                {preparationIssue && onRetryVisualize ? <Pressable accessibilityRole="button" onPress={onRetryVisualize} style={{ minHeight: 44 }}><Text style={styles.chartLinkText}>Retry Vision images</Text></Pressable> : null}
                {preparationIssue && onUseAvailableImages ? <Pressable accessibilityRole="button" onPress={onUseAvailableImages} style={{ minHeight: 44 }}><Text style={styles.chartLinkText}>Continue with available images</Text></Pressable> : null}
                <VisionChartLink chart={chartSummary} width={width} onPress={onChart} bottomInset={DOCK_HEIGHT + 36 + insets.bottom} />
              </>
            )}
            {(notice || error) && <Text style={styles.error}>{notice || error}</Text>}
          </View>
        </ScrollView>
      </KeyboardAvoidingView></View>
      {pinnedBelow&&!contextualBlocked?<Pressable testID="vision-pinned-below" accessibilityRole="button" accessibilityLabel="Pinned further down. Show me" onPress={()=>{void revealPinned();}}
        style={{position:'absolute',bottom:insets.bottom+12,alignSelf:'center',height:52,paddingHorizontal:20,borderRadius:30,backgroundColor:'#111C23',justifyContent:'center',zIndex:46}}>
        <Text style={{fontFamily:'Inter-Medium',fontSize:13,color:'#FBF9F4'}}>Pinned further down · Show me</Text>
      </Pressable>:dock.visible?<View testID="vision-bottom-dock" pointerEvents="box-none" style={[styles.dock,{paddingBottom:insets.bottom+14}]}>
        <Pressable testID="vision-begin-dock" accessibilityRole="button" accessibilityLabel="Begin Visualize" accessibilityState={{disabled:!visualizeReady}}
          disabled={!visualizeReady} onPress={beginVisualize} style={({pressed})=>[styles.dockBegin,!visualizeReady&&styles.dockDisabled,pressed&&{opacity:.86}]}>
          <Eye size={20} color={colors.paper} />
          <Text numberOfLines={1} style={styles.dockBeginText}>{visualizeReady?(justAdded?'Sit with it now · Begin':'Begin Visualize'):'Preparing your Vision…'}</Text>
        </Pressable>
        <Pressable testID="vision-board-add" accessibilityRole="button" accessibilityLabel="Add to Vision" disabled={busy} onPress={()=>addImage()} style={({pressed})=>[styles.dockRound,pressed&&{opacity:.8}]}>
          <Plus size={22} color={colors.text.primary} />
        </Pressable>
        {/* DEFERRED: the dock button opened the Board layout sheet: onPress={()=>{setLayoutSheetOpen(true);setPreviewLayout(boardLayout??'CLASSIC');}} */}
        {onUpdateBoardLayout?<Pressable testID="vision-layout-open" accessibilityRole="button" disabled={busy}
          accessibilityLabel={`Board layout: ${VISION_LAYOUT_NAMES[previewLayout??boardLayout??'CLASSIC']}`} accessibilityHint="Switches to the next layout"
          onPress={cycleLayout} style={({pressed})=>[styles.dockRound,pressed&&{opacity:.8}]}>
          <PanelsTopLeft size={22} color={colors.text.primary} />
        </Pressable>:null}
      </View>:null}
      {layoutName&&dock.visible?<View testID="vision-layout-name" pointerEvents="none" accessibilityLiveRegion="polite"
        style={[styles.layoutName,{bottom:insets.bottom+14+DOCK_HEIGHT+12}]}><Text style={styles.layoutNameText}>{layoutName}</Text></View>:null}
      {/* DEFERRED (E1): the floating Begin dock.
      {false&&dock.visible&&visualizeReady?<Animated.View testID="vision-begin-dock-surface" pointerEvents="box-none"
        style={{position:'absolute',bottom:insets.bottom+12,alignSelf:'center',height:52,borderRadius:30,borderWidth:1,borderColor:dockBorder,backgroundColor:dockBackground,zIndex:45}}>
        <Pressable testID="vision-begin-dock" accessibilityRole="button" accessibilityLabel="Begin Visualize" onPress={beginVisualize}
          style={{height:52,paddingHorizontal:24,justifyContent:'center'}}>
          <Text style={{fontFamily:'EBGaramond-Medium',fontSize:18,color:'#FBF9F4',textShadowColor:'rgba(0,0,0,0.55)',textShadowRadius:4,textShadowOffset:{width:0,height:1}}}>{justAdded?'Sit with it now · Begin':'Begin Visualize'}</Text>
        </Pressable>
      </Animated.View>:null} */}
      {mutationFeedback?.message||error?<View testID="vision-mutation-feedback" accessibilityLiveRegion="polite" style={{position:'absolute',bottom:insets.bottom+(dock.visible||boardInteracting?DOCK_HEIGHT+28:14),alignSelf:'center',maxWidth:'94%',paddingLeft:16,paddingRight:6,paddingVertical:4,minHeight:44,borderRadius:26,backgroundColor:'#17232A',flexDirection:'row',alignItems:'center',gap:8,zIndex:50}}>
        <Text style={{color:'#FBF9F4',fontFamily:'Inter-Medium',fontSize:12,flexShrink:1}}>{mutationFeedback?.pending?'Saving…':error??mutationFeedback?.message}</Text>
        {error&&onRetrySave&&!mutationFeedback?.pending?<Pressable accessibilityRole="button" accessibilityLabel="Retry saving Vision" onPress={onRetrySave} style={{minWidth:54,minHeight:38,alignItems:'center',justifyContent:'center'}}><Text style={{color:'#FFF'}}>Retry</Text></Pressable>:null}
        {mutationFeedback?.undo?<Pressable accessibilityRole="button" onPress={()=>{void mutationFeedback.undo?.();}} style={{minWidth:54,minHeight:38,alignItems:'center',justifyContent:'center',borderRadius:22,backgroundColor:'#3D484E'}}><Text style={{color:'#FFF'}}>Undo</Text></Pressable>:null}
      </View>:null}
      {onUpdateBoardLayout?<VisionLayoutSheet visible={layoutSheetOpen} current={boardLayout??'CLASSIC'} onPreview={setPreviewLayout} onClose={closeLayout} onApply={layout=>{void applyLayout(layout);}} busy={busy}
        tiles={boardTiles} notes={notes} intention={anchorIntention} category={anchorCategory} art={anchorArt} width={boardWidth}/>:null}
      <VisionStatusBarScrim tone="dark" />
      {onUpdateSceneCaption ? <VisionPhotoCaptionEditor
        visible={captionSceneId !== null}
        caption={tiles.find(tile => tile.sceneId === captionSceneId)?.caption}
        onSave={caption => {
          if(!captionSceneId)return Promise.resolve(false);
          const id=captionSceneId;
          const version=(captionSaveVersions.current.get(id)??0)+1;
          captionSaveVersions.current.set(id,version);
          setCaptionDrafts(previous=>({...previous,[id]:caption}));
          void onUpdateSceneCaption(id,caption).then(saved=>{
            if(!saved)setNotice("Couldn't save that caption. It's back as it was.");
          }).catch(()=>setNotice("Couldn't save that caption. It's back as it was.")).finally(()=>{
            if(captionSaveVersions.current.get(id)!==version)return;
            captionSaveVersions.current.delete(id);
            setCaptionDrafts(previous=>{const next={...previous};delete next[id];return next;});
          });
          // The board already shows this draft. Close the editor while the queued,
          // durable server save finishes in the background.
          return Promise.resolve(true);
        }}
        onClose={() => setCaptionSceneId(null)}
      /> : null}
      {!leadTip && <ScreenTeaching screen="vision" queue={teachingQueue} reducedMotion={reduceMotion} targets={{}} />}
      <VisionAddSheet visible={addSheetOpen} onClose={closeAddSheet} onChoose={chooseAdd} />
      {menuOpen && mode === 'view' && (
        <>
          <Pressable testID="vision-menu-dismiss" style={StyleSheet.absoluteFill} accessible={false} onPress={() => setMenuOpen(false)} />
          <View accessibilityViewIsModal style={[styles.menu, { top: insets.top + 50 }]}>
            {onShare ? <Pressable accessibilityRole="button" accessibilityLabel="Share Vision"
              onPress={() => {
                setMenuOpen(false);
                onShare({
                  layout: previewLayout ?? boardLayout ?? 'CLASSIC',
                  width: boardWidth,
                  tiles: arrangement ? boardTiles.map(tile => ({
                    ...tile,
                    slotIndex: arrangement.slotMap.indexOf(tile.sceneId),
                    focal: arrangement.focals[tile.sceneId] ?? null,
                  })) : boardTiles,
                });
              }} style={styles.menuItem}>
              <Text style={styles.chartLinkText}>Share Vision</Text>
            </Pressable> : null}
            <Pressable accessibilityRole="button" accessibilityLabel="Edit Vision" onPress={() => { setMenuOpen(false); setMode('edit'); }} style={styles.menuItem}>
              <Text style={styles.chartLinkText}>Edit Vision</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Manage images (${tiles.length})`} accessibilityState={{ expanded: manageImages }}
              onPress={() => { setMenuOpen(false); setManageImages(value => !value); }} style={styles.menuItem}>
              <Text style={styles.chartLinkText}>{manageImages ? 'Close images' : `Manage images (${tiles.length})`}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Archive Vision" onPress={archive} style={styles.menuItem}>
              <Text style={styles.archiveText}>Archive Vision</Text>
            </Pressable>
          </View>
        </>
      )}
    </VisionPaperSurface>
  );
}

/** The bottom dock's button height (E1). */
const DOCK_HEIGHT = 58;
/** One line under the board (E3). */
export const BOARD_HINT = 'Tap a photo for its tools. Press and hold, then drag, to move it to any spot.';

const styles = StyleSheet.create({
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 45, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, paddingTop: 14 },
  dockBegin: { flex: 1, height: DOCK_HEIGHT, borderRadius: 99, backgroundColor: '#14162B', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    shadowColor: '#14162B', shadowOpacity: .35, shadowRadius: 12, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  dockDisabled: { opacity: .55 },
  dockBeginText: { flexShrink: 1, fontFamily: 'EBGaramond-Medium', fontSize: 20, color: '#FBF9F4' },
  dockRound: { width: DOCK_HEIGHT, height: DOCK_HEIGHT, borderRadius: DOCK_HEIGHT / 2, alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#FBF9F4', borderWidth: 1, borderColor: '#DDD6C9' },
  layoutName: { position: 'absolute', right: 18, zIndex: 46, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, backgroundColor: '#14162B' },
  layoutNameText: { fontFamily: 'Inter-Medium', fontSize: 13, color: '#FBF9F4' },
  boardHint: { fontFamily: 'Inter-Regular', fontSize: 12.5, lineHeight: 17, color: '#77736A', textAlign: 'center', paddingHorizontal: 24, paddingTop: 4, paddingBottom: 12 },
  sectionRule: { width: 32, height: 2, backgroundColor: VISION_GOLD, marginBottom: spacing[2] },
  root: { flex: 1 },
  flex: { flex: 1 },
  bandContent: { paddingHorizontal: PAGE_GUTTER, gap: spacing[4] },
  boardWrap: { paddingHorizontal: BOARD_GUTTER, paddingTop: spacing[3], alignItems: 'center' },
  bandTail: { height: spacing[5] },
  menuButton: { width: 40, height: 40, alignItems: 'flex-end', justifyContent: 'center' },
  menu: { position: 'absolute', right: 18, zIndex: 5, padding: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border.default, borderRadius: radii.md },
  menuItem: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  archiveText: { ...typography.labelMD, color: colors.semantic.error },
  body: { paddingHorizontal: PAGE_GUTTER, paddingTop: spacing[3], gap: spacing[2] },
  heading: { fontFamily: 'EBGaramond-Medium', fontSize: 28, lineHeight: 34, letterSpacing: -0.4, color: colors.text.primary },
  description: { ...typography.bodyMD, color: colors.text.primary, lineHeight: 23 },
  visualize: { marginTop: 0, backgroundColor: colors.ink.base, borderColor: colors.ink.base },
  disclosure: { ...typography.bodySM, color: colors.text.primary, textDecorationLine: 'underline' },
  pressed: { opacity: 0.72 },
  textInput: { ...typography.bodyMD, color: colors.text.primary, minHeight: 168, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border.default, backgroundColor: colors.surface, padding: spacing[4] },
  meter: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing[3] },
  meterHint: { ...typography.caption, color: colors.text.secondary, flex: 1 },
  counter: { ...typography.caption, color: colors.text.tertiary },
  error: { ...typography.caption, color: colors.semantic.error },
  chartPosition: { ...typography.labelMD, color: colors.text.secondary, marginTop: spacing[1] },
  chartLinkText: { ...typography.labelMD, color: colors.text.primary },
});
