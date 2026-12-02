'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { getOrCreateUser } from '@/lib/names';
import Modal from './ui/Modal';
import { useUnplayableSkip } from './hooks/useUnplayableSkip';
import type { Room, QueueItem, UserRole } from '@/lib/types';
import type { YTPlayer } from './hooks/useYouTubePlayer';
import { electTimeSource, type PlaybackAnchor } from '@/lib/playbackSync';
import { getRoomShortcutAction, isEditableShortcutTarget } from '@/lib/keyboardShortcuts';
import { usePlaybackSync } from './hooks/usePlaybackSync';
import { setTime as setStoreTime } from './hooks/playbackTimeStore';
import { useTheme } from '@/components/theme/ThemeProvider';

// Hooks
import { useIdentity } from './hooks/useIdentity';
import { useRoomSync } from './hooks/useRoomSync';
import { useYouTubePlayer } from './hooks/useYouTubePlayer';
import { usePlayback } from './hooks/usePlayback';
import { useQueue } from './hooks/useQueue';
import { useAutoSuggest } from './hooks/useAutoSuggest';
import { useDiscovery } from './hooks/useDiscovery';
import { useChat } from './hooks/useChat';
import { useGameSession } from './hooks/useGameSession';
import { useSudokuSession } from './hooks/useSudokuSession';

// Context
import { RoomProvider } from './RoomContext';

// New components
import Header from './Header';
import Player from './Player';
import ReactionBar from './ReactionBar';
import CrewStrip from './CrewStrip';
import Queue from './Queue';
import Discover from './Discover';
import Chat from './Chat';
import MobileNav from './MobileNav';
import MiniPlayer from './MiniPlayer';
import StarField from './ui/StarField';
import SettingsModal from './modals/SettingsModal';
import ImagePreviewModal from './modals/ImagePreviewModal';
import GameCreateModal from './game/GameCreateModal';
import MinesweeperBoard from './game/MinesweeperBoard';
import SudokuBoard from './game/SudokuBoard';
import type { Level } from '@/lib/types';

function detectTimezone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jakarta'; }
  catch { return 'Asia/Jakarta'; }
}

interface RoomClientProps {
  initialRoom: Room;
  initialQueue: QueueItem[];
}

type MobileTab = 'player' | 'queue' | 'chat';

const sudokuFallbackColors = [
  '#22c55e', '#3b82f6', '#ef4444', '#f59e0b', '#8b5cf6',
  '#ec4899', '#14b8a6', '#f97316', '#06b6d4', '#84cc16',
  '#6366f1', '#d946ef', '#0ea5e9', '#10b981', '#e11d48',
  '#a855f7', '#eab308', '#64748b', '#dc2626', '#2563eb',
];

function sudokuColorForUser(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return sudokuFallbackColors[hash % sudokuFallbackColors.length];
}

export default function RoomClient({ initialRoom, initialQueue }: RoomClientProps) {
  const { theme, toggleTheme } = useTheme();

  // No name gate: everyone walks straight in with their generated name and can
  // rename from the crew strip (PRODUCT.md: one link is the whole onboarding).
  const [usernameState, setUsernameState] = useState<'loading' | 'ready'>('loading');

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      getOrCreateUser();
      setUsernameState('ready');
    });
    return () => { cancelled = true; };
  }, []);

  const [room, setRoom] = useState<Room>(initialRoom);
  const [queue, setQueue] = useState<QueueItem[]>(initialQueue);
  const [mobileTab, setMobileTab] = useState<MobileTab>('player');
  const [isMobile, setIsMobile] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showGameCreate, setShowGameCreate] = useState(false);
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [pendingGameType, setPendingGameType] = useState<'minesweeper' | 'sudoku'>('minesweeper');
  const [activeGameType, setActiveGameType] = useState<'minesweeper' | 'sudoku'>('minesweeper');
  const [openAddSongSignal, setOpenAddSongSignal] = useState(0);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [adminError, setAdminError] = useState('');
  const [adminLoading, setAdminLoading] = useState(false);
  const [userTimezone] = useState(() => detectTimezone());

  // Shared refs
  const playerRef = useRef<YTPlayer | null>(null);
  const roomRef = useRef(initialRoom);
  const queueRef = useRef(initialQueue);
  const isSpeakerRef = useRef(false);
  const anchorRef = useRef<PlaybackAnchor>({
    base: initialRoom.current_playback_time || 0,
    receivedAt: 0,
    isPlaying: false,
  });
  const isSourceRef = useRef(false);
  const isTransitioningRef = useRef(false);
  const isLoadingVideoRef = useRef(false);
  const handleNextRef = useRef<() => void>(() => {});
  const isChatVisibleRef = useRef(false);
  const playerContainerRef = useRef<HTMLDivElement>(null!);
  const onPlayerErrorRef = useRef<(code: number, youtubeId: string | null) => void>(() => {});
  const onTrackUnplayableRef = useRef<(payload: Record<string, unknown>) => void>(() => {});

  // Stable broadcast ref — populated after useRoomSync runs
  const broadcastRef = useRef<(event: string, payload: Record<string, unknown>) => void>(() => {});
  // Stable addSongToQueue ref — populated after useQueue runs
  const addSongRef = useRef<(id: string, title: string, thumb: string, dur: number) => Promise<void>>(async () => {});

  useEffect(() => { roomRef.current = room; }, [room]);
  useEffect(() => { queueRef.current = queue; }, [queue]);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1024px)');
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setIsMobile(mq.matches);
    });
    const h = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', h);
    return () => {
      cancelled = true;
      mq.removeEventListener('change', h);
    };
  }, []);
  useEffect(() => { isChatVisibleRef.current = mobileTab === 'chat'; }, [mobileTab]);

  // ── Identity (uses broadcastRef so it can run before useRoomSync) ─────────
  const {
    currentUser, setCurrentUser, currentUserRef, myRole, myRoleRef, setIsAdmin,
    handleUsernameChange, renameSelf,
  } = useIdentity({
    initialRoom, room, setRoom,
    broadcast: (e, p) => broadcastRef.current(e, p),
    onShowExtensionPopup: () => {},
  });

  // ── YouTube player ────────────────────────────────────────────────────────
  const {
    isSpeaker, toggleSpeaker, playerReady, playerReadyRef,
    duration, showPlayerOverlay, setShowPlayerOverlay, overlayTimerRef,
  } = useYouTubePlayer({
    room, roomRef,
    currentSong: queue[room.current_song_index] || null,
    isSpeakerRef, handleNextRef, isTransitioningRef, isLoadingVideoRef,
    playerRef, anchorRef, onPlayerErrorRef,
  });
  useEffect(() => { isSpeakerRef.current = isSpeaker; }, [isSpeaker]);

  // ── Chat (before useRoomSync to provide setChatMessages) ──────────────────
  const {
    chatMessages, setChatMessages, chatInput, setChatInput,
    sendingChat, uploadingImage, unreadChatCount, setUnreadChatCount,
    chatToast, setChatToast,
    chatEndRef, handleSendChat, uploadImage,
    loadingOlderChat, hasOlderChat, loadOlderChat,
    replyTo, setReplyTo,
  } = useChat({
    roomId: initialRoom.id, currentUser, currentUserRef,
    addSongToQueue: (id, title, thumb, dur) => addSongRef.current(id, title, thumb, dur),
    isChatVisibleRef,
  });

  // ── Realtime sync ─────────────────────────────────────────────────────────
  const { users, broadcast } = useRoomSync({
    initialRoom, currentUser, myRoleRef, isSpeakerRef,
    playerRef: playerRef as React.RefObject<unknown>,
    playerReadyRef, handleNextRef,
    setRoom, setQueue, setCurrentUser, setChatMessages,
    currentUserRef, isChatVisibleRef,
    isSpeaker, myRole, room,
    onTrackUnplayableRef,
  });

  // ── Unplayable tracks: detect, tell the room, count down, server skips ────
  const { notice: unplayableNotice, reportPlayerError, onTrackUnplayable, skipNow } = useUnplayableSkip({
    room, queue, users, myId: currentUser?.user_id, isSpeaker, broadcast, setRoom,
  });
  useEffect(() => {
    onPlayerErrorRef.current = reportPlayerError;
    onTrackUnplayableRef.current = onTrackUnplayable;
  }, [reportPlayerError, onTrackUnplayable]);

  // ── Game Session ──────────────────────────────────────────────────────────
  const {
    session, board, myTurn, startSession, joinSession, makeMove, playAgain, finishSession,
  } = useGameSession(room.id, currentUser ?? null);

  const {
    session: sudokuSession, grid: sudokuGrid, scores: sudokuScores,
    startSession: startSudokuSession, joinSession: joinSudokuSession,
    submitCell, playAgain: playSudokuAgain, finishSession: finishSudokuSession,
  } = useSudokuSession(room.id, currentUser ?? null);

  const handleCreateGame = useCallback(async (level: Level) => {
    if (!currentUser) return;
    const sessionId = pendingGameType === 'sudoku'
      ? await startSudokuSession(level)
      : await startSession(level);
    if (sessionId) {
      setShowGameCreate(false);
      setActiveGameId(sessionId);
      setActiveGameType(pendingGameType);
    }
  }, [currentUser, pendingGameType, startSession, startSudokuSession]);

  const handleOpenGameCreate = useCallback((gameType: 'minesweeper' | 'sudoku') => {
    setPendingGameType(gameType);
    setShowGameCreate(true);
  }, []);

  const inviteSentRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      session &&
      session.host_id === currentUser?.user_id &&
      !session.chat_message_id &&
      inviteSentRef.current !== session.id
    ) {
      inviteSentRef.current = session.id;
      handleSendChat(undefined, 'game_invite', {
        id: session.id,
        game_type: 'minesweeper',
        level: session.level,
        status: session.status,
        players: session.players,
        host_id: session.host_id,
        host_username: session.host_username,
        current_turn_index: session.current_turn_index,
        room_id: session.room_id,
        created_at: session.created_at,
        updated_at: session.updated_at,
      });
    }
  }, [session, currentUser?.user_id, handleSendChat]);

  const sudokuInviteSentRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      sudokuSession &&
      sudokuSession.host_id === currentUser?.user_id &&
      !sudokuSession.chat_message_id &&
      sudokuInviteSentRef.current !== sudokuSession.id
    ) {
      sudokuInviteSentRef.current = sudokuSession.id;
      handleSendChat(undefined, 'game_invite', {
        id: sudokuSession.id,
        game_type: 'sudoku',
        level: sudokuSession.level,
        status: sudokuSession.status,
        players: sudokuSession.players,
        host_id: sudokuSession.host_id,
        host_username: sudokuSession.host_username,
        current_turn_index: sudokuSession.current_turn_index,
        room_id: sudokuSession.room_id,
        created_at: sudokuSession.created_at,
        updated_at: sudokuSession.updated_at,
      });
    }
  }, [sudokuSession, currentUser?.user_id, handleSendChat]);

  const handleJoinGame = useCallback(async (sessionId: string) => {
    setActiveGameId(sessionId);
    if (sudokuSession?.id === sessionId) {
      setActiveGameType('sudoku');
      await joinSudokuSession(sessionId);
      return;
    }
    setActiveGameType('minesweeper');
    await joinSession(sessionId);
  }, [joinSession, joinSudokuSession, sudokuSession]);

  const gamePlayers = useMemo(() => {
    if (!session) return [];
    return session.players.map(pid => {
      // 1. presence (most live)
      const presenceUser = users.find(u => u.user_id === pid);
      if (presenceUser) return { user_id: pid, username: presenceUser.username };
      // 2. stored in session (written on join)
      const storedName = session.player_usernames?.[pid];
      if (storedName) return { user_id: pid, username: storedName };
      // 3. self
      if (currentUser && pid === currentUser.user_id) return { user_id: pid, username: currentUser.username };
      return { user_id: pid, username: 'Unknown' };
    });
  }, [session, users, currentUser]);

  const gameUsernames = useMemo(() => gamePlayers.map(p => p.username), [gamePlayers]);

  const sudokuPlayerColors = useMemo(() => {
    if (!sudokuSession) return {};
    const colors: Record<string, string> = {};
    const playerIds = new Set(sudokuSession.players);
    for (const row of sudokuGrid ?? []) {
      for (const cell of row) if (cell.filledBy) playerIds.add(cell.filledBy);
    }
    for (const pid of playerIds) {
      const presenceUser = users.find(u => u.user_id === pid);
      colors[pid] = presenceUser?.avatar_color ?? sudokuColorForUser(pid);
    }
    return colors;
  }, [sudokuGrid, sudokuSession, users]);

  useEffect(() => { broadcastRef.current = broadcast; }, [broadcast]);

  // ── Playback ──────────────────────────────────────────────────────────────
  const { broadcastPlayback, handlePlayPause, handleNext, handlePrev, handleJumpTo } = usePlayback({
    room, roomRef, queueRef, isSpeaker, isSpeakerRef,
    playerRef, playerReadyRef, broadcast, currentUser,
    isTransitioningRef, isLoadingVideoRef, handleNextRef, setRoom, queue,
  });
  useEffect(() => { handleNextRef.current = handleNext; }, [handleNext]);

  // ── Time-level playback sync ──────────────────────────────────────────────
  usePlaybackSync({ room, roomRef, isSpeaker, hasSpeaker: isSpeaker || users.some((user) => user.is_speaker), playerRef, playerReadyRef, isSourceRef, anchorRef });

  // ── Auto-suggestion ───────────────────────────────────────────────────────
  useAutoSuggest({ room, queue, roomRef, queueRef, isSourceRef });

  // ── Queue ─────────────────────────────────────────────────────────────────
  const {
    searching, searchQuery, setSearchQuery, searchResults, setSearchResults,
    nextPageToken, loadingMore, addingUrl, shuffling, dragOverIndex,
    queueSearchQuery, setQueueSearchQuery, searchMatchIndices, searchMatchCurrentIdx, setSearchMatchCurrentIdx,
    handleSearch, handleLoadMore, addSongToQueue, removeSong, restoreSong, promoteSuggestion, handleShuffle,
    handleDragStart, handleDragOver, handleDragLeave, handleDrop, moveSongToNext,
  } = useQueue({
    room, roomRef, queue, queueRef, setQueue, setRoom, currentUser,
    canAddSongs: myRole !== 'muted',
    canPlayPause: myRole === 'admin' || myRole === 'moderator',
    canRearrange: myRole === 'admin' || myRole === 'moderator',
    broadcast, broadcastPlayback,
  });
  useEffect(() => { addSongRef.current = addSongToQueue; }, [addSongToQueue]);

  // ── Discovery ─────────────────────────────────────────────────────────────
  const {
    trendingVideos, latestVideos, freshVideos,
    trendingLoading, latestLoading, freshLoading,
    fetchTrending,
  } = useDiscovery({ userTimezone });

  // ── Role + privacy callbacks ──────────────────────────────────────────────
  const saveAdminSetting = useCallback(async (setting: string, value: unknown) => {
    const response = await fetch(`/api/rooms/${initialRoom.slug}/admin`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setting, value }),
    });
    if (!response.ok) throw new Error('Admin session expired or setting could not be saved.');
  }, [initialRoom.slug]);

  const updateUserRole = useCallback(async (userId: string, newRole: UserRole) => {
    if (newRole === 'admin') return;
    await saveAdminSetting('user_role', { user_id: userId, role: newRole });
    const updatedRoles = { ...(room.user_roles || {}), [userId]: newRole };
    setRoom((prev) => ({ ...prev, user_roles: updatedRoles }));
    broadcast('role_update', { default_role: room.default_role, user_roles: updatedRoles });
  }, [room.user_roles, room.default_role, broadcast, saveAdminSetting]);

  const updateDefaultRole = useCallback(async (newRole: UserRole) => {
    await saveAdminSetting('default_role', newRole);
    setRoom((prev) => ({ ...prev, default_role: newRole }));
    broadcast('role_update', { default_role: newRole, user_roles: room.user_roles });
  }, [room.user_roles, broadcast, saveAdminSetting]);

  const updatePrivacy = useCallback(async (isPrivate: boolean) => {
    await saveAdminSetting('privacy', !isPrivate);
    setRoom((prev) => ({ ...prev, is_public: !isPrivate }));
    broadcast('role_update', { default_role: room.default_role, user_roles: room.user_roles });
  }, [room.default_role, room.user_roles, broadcast, saveAdminSetting]);

  // ── Time source election ──────────────────────────────────────────────────
  useEffect(() => {
    const sourceId = electTimeSource(users);
    isSourceRef.current = !!currentUser && currentUser.user_id === sourceId;
  }, [users, currentUser?.user_id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Volume + seek ─────────────────────────────────────────────────────────
  const handleVolumeChange = useCallback((v: number) => {
    const db = Math.round(v * 100);
    setRoom((prev) => ({ ...prev, volume: db }));
    broadcast('volume_change', { volume: db });
    supabase.from('rooms').update({ volume: db }).eq('id', initialRoom.id).then(() => {});
  }, [broadcast, initialRoom.id]);

  const handleToggleRepeat = useCallback(() => {
    const next = !room.repeat;
    // Repeat and auto-suggest are mutually exclusive — turning repeat ON
    // forces auto-suggest OFF.
    setRoom((prev) => ({ ...prev, repeat: next, auto_suggest: next ? false : prev.auto_suggest }));
    broadcast('repeat_toggle', { repeat: next });
    if (next) broadcast('auto_suggest_toggle', { auto_suggest: false });
    supabase.from('rooms')
      .update(next ? { repeat: true, auto_suggest: false } : { repeat: false })
      .eq('id', initialRoom.id).then(() => {});
  }, [room.repeat, broadcast, initialRoom.id]);

  const handleToggleAutoSuggest = useCallback(() => {
    if (room.repeat) return; // disabled while repeat is on
    const next = !room.auto_suggest;
    setRoom((prev) => ({ ...prev, auto_suggest: next }));
    broadcast('auto_suggest_toggle', { auto_suggest: next });
    supabase.from('rooms').update({ auto_suggest: next }).eq('id', initialRoom.id).then(() => {});
  }, [room.repeat, room.auto_suggest, broadcast, initialRoom.id]);

  const handleSeek = useCallback((t: number) => {
    setStoreTime(t);
    const playbackUpdatedAt = new Date().toISOString();
    anchorRef.current = { base: t, receivedAt: performance.now(), isPlaying: roomRef.current.is_playing };
    setRoom((prev) => ({ ...prev, current_playback_time: t, playback_updated_at: playbackUpdatedAt }));
    broadcast('seek_request', { time: t });
    supabase.from('rooms').update({
      current_playback_time: t,
      playback_updated_at: playbackUpdatedAt,
    }).eq('id', initialRoom.id).then(() => {});
  }, [broadcast, initialRoom.id]);

  // ── Derived ───────────────────────────────────────────────────────────────
  const currentSong = queue[room.current_song_index] || null;
  const canPlayPause = myRole === 'admin' || myRole === 'moderator';
  const canSeek = myRole === 'admin' || myRole === 'moderator';
  const canVolume = myRole === 'admin' || myRole === 'moderator';
  const canRearrange = myRole === 'admin' || myRole === 'moderator';
  const canAutoSuggest = myRole === 'admin' || myRole === 'moderator';
  const canAddSongs = myRole !== 'muted';
  const queuedVideoIds = useMemo(() => new Set(queue.map((q) => q.youtube_id)), [queue]);

  const leave = useCallback(() => { window.location.href = '/'; }, []);

  const openAddSongSearch = useCallback(() => {
    if (isMobile) setMobileTab('queue');
    setOpenAddSongSignal((signal) => signal + 1);
  }, [isMobile]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = getRoomShortcutAction(event, isEditableShortcutTarget(event.target));
      if (!action) return;

      event.preventDefault();
      if (action === 'open-add-song') {
        openAddSongSearch();
        return;
      }
      if (!canPlayPause) return;
      if (action === 'play-pause') handlePlayPause();
      else if (action === 'next') handleNext();
      else if (action === 'previous') handlePrev();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canPlayPause, handleNext, handlePlayPause, handlePrev, openAddSongSearch]);

  const handleChatTabSwitch = (tab: MobileTab) => {
    setMobileTab(tab);
    if (tab === 'chat') setUnreadChatCount(0);
  };

  // ── Context value ─────────────────────────────────────────────────────────
  const contextValue = {
    room, queue, users, currentUser, myRole, currentSong,
    canPlayPause, canSeek, canVolume, canRearrange, canAutoSuggest, canAddSongs, isSpeaker, duration,
    broadcast, theme, toggleTheme,
  };

  // Shared Queue props (used in both desktop and mobile)
  const queueProps = {
    queueSearchQuery, setQueueSearchQuery,
    searchMatchIndices, searchMatchCurrentIdx, setSearchMatchCurrentIdx,
    shuffling, dragOverIndex,
    onJumpTo: handleJumpTo,
    onRemoveSong: removeSong,
    onRestoreSong: restoreSong,
    onPromoteSuggestion: promoteSuggestion,
    onMoveSongToNext: (e: React.MouseEvent, sourceIndex: number) => moveSongToNext(e, sourceIndex),
    onShuffle: handleShuffle,
    onDragStart: handleDragStart,
    onDragOver: handleDragOver,
    onDragLeave: handleDragLeave,
    onDrop: handleDrop,
    onAdd: addSongToQueue,
    onToggleRepeat: handleToggleRepeat,
    onToggleAutoSuggest: handleToggleAutoSuggest,
    openAddSignal: openAddSongSignal,
  };

  const playerProps = {
    playerRef, playerContainerRef, playerReady,
    showPlayerOverlay, setShowPlayerOverlay, overlayTimerRef,
    isSpeaker,
    onPlayPause: handlePlayPause,
    onNext: handleNext,
    onPrev: handlePrev,
    onToggleSpeaker: toggleSpeaker,
    onAddSong: openAddSongSearch,
    unplayableNotice,
    onSkipUnplayableNow: skipNow,
    onSeek: handleSeek,
    volume: (room.volume ?? 80) / 100,
    onVolumeChange: handleVolumeChange,
  };

  const discoverProps = {
    searching, searchQuery, setSearchQuery,
    searchResults, nextPageToken, loadingMore, addingUrl,
    trendingVideos, latestVideos, freshVideos,
    trendingLoading, latestLoading, freshLoading,
    onSearch: handleSearch,
    onLoadMore: handleLoadMore,
    onAddSong: addSongToQueue,
    queuedVideoIds,
  };
  const discoverEl = (onAdd: typeof addSongToQueue) => <Discover {...discoverProps} onAddSong={onAdd} embedded />;

  const chatProps = {
    chatMessages, chatInput, setChatInput,
    sendingChat, uploadingImage, unreadChatCount,
    chatEndRef,
    loadingOlderChat,
    hasOlderChat,
    onLoadOlderChat: loadOlderChat,
    onSendChat: handleSendChat,
    onUploadImage: uploadImage,
    onAddSongFromChat: (youtubeId: string, title: string, _artist: string, duration: string) => {
      // "m:ss" or "h:mm:ss" → seconds, so the queue shows a real length
      const secs = (duration || '').split(':').reduce((acc, part) => acc * 60 + (Number(part) || 0), 0);
      // Rejects on failure so the chat card can show "Failed, retry".
      return addSongToQueue(youtubeId, title, `https://img.youtube.com/vi/${youtubeId}/mqdefault.jpg`, secs);
    },
    onPreviewImage: setPreviewImage,
    onSeen: () => setUnreadChatCount(0),
    onCreateGame: handleOpenGameCreate,
    onJoinGame: handleJoinGame,
    activeSession: session,
    activeSudokuSession: sudokuSession,
    replyTo,
    setReplyTo,
  };

  if (usernameState === 'loading') {
    return (
      <div style={{
        position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'var(--bg)',
      }}>
        <div className="live-dot" style={{ width: 14, height: 14 }} />
      </div>
    );
  }

  return (
    <RoomProvider value={contextValue}>
      <div className="room-shell" style={{ position: 'relative', display: 'flex', flexDirection: 'column', zIndex: 1 }}>
        <div className="cosmos-bg" />
        <StarField n={24} seed={initialRoom.slug.length + 3} />

        <div
          style={{
            flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column',
            padding: isMobile ? `10px 12px ${mobileTab === 'player' ? 96 : 166}px` : '20px 22px 22px',
            overflow: isMobile ? 'auto' : 'hidden',
            position: 'relative',
          }}
        >
          <Header onLeave={leave} onOpenSettings={() => setShowSettings(true)} canOpenSettings={myRole === 'admin'} />
          <div style={{ position: 'absolute', top: isMobile ? 72 : 80, right: isMobile ? 14 : 24, zIndex: 30 }}>
            {myRole === 'admin' ? (
              <button type="button" className="btn" onClick={async () => {
                await fetch(`/api/rooms/${initialRoom.slug}/admin`, { method: 'DELETE' });
                setIsAdmin(false);
                setShowSettings(false);
              }}>Log out admin</button>
            ) : (
              <button type="button" className="btn" onClick={() => setShowAdminLogin(true)}>Admin login</button>
            )}
          </div>

          {showAdminLogin && (
            <Modal title="Admin login" onClose={() => setShowAdminLogin(false)}>
              <form onSubmit={async (event) => {
                event.preventDefault(); setAdminLoading(true); setAdminError('');
                try {
                  const response = await fetch(`/api/rooms/${initialRoom.slug}/admin`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password: adminPassword }),
                  });
                  const result = await response.json();
                  if (!response.ok) throw new Error(result.error || 'Could not log in.');
                  setIsAdmin(true); setShowAdminLogin(false); setAdminPassword('');
                } catch (error) { setAdminError(error instanceof Error ? error.message : 'Could not log in.'); }
                finally { setAdminLoading(false); }
              }} style={{ padding: 20 }}>
                <p>Enter the password set when this room was created. This browser will remember you for 90 days.</p>
                <input className="field" type="password" autoComplete="current-password" required
                  value={adminPassword} onChange={(event) => setAdminPassword(event.target.value)}
                  placeholder="Room admin password" style={{ width: '100%' }} />
                {adminError && <p role="alert">{adminError}</p>}
                <button type="submit" className="btn btn-accent" disabled={adminLoading} style={{ marginTop: 12 }}>
                  {adminLoading ? 'Checking…' : 'Log in as admin'}
                </button>
              </form>
            </Modal>
          )}

          {!isMobile ? (
            <div
              style={{
                flex: 1, minHeight: 0,
                display: 'grid',
                gridTemplateColumns: 'minmax(320px, 1.1fr) minmax(300px, 1fr) minmax(330px, 1.12fr)',
                gap: 18,
              }}
            >
              {/* Left col: what's playing, then who's here */}
              <div className="col noscb" style={{ gap: 14, minHeight: 0, overflowY: 'auto', padding: '2px 10px 10px 2px' }}>
                <Player {...playerProps} />
                <ReactionBar />
                <CrewStrip onUpdateUserRole={updateUserRole} onRenameMe={renameSelf} />
              </div>

              {/* Mid col: Queue (Discover lives inside its Add a song dialog) */}
              <div className="col" style={{ minHeight: 0, paddingBottom: 10 }}>
                <Queue {...queueProps} discover={discoverEl} />
              </div>

              {/* Right col: Chat, full height */}
              <div className="col" style={{ minHeight: 0, paddingBottom: 10 }}>
                <Chat {...chatProps} />
              </div>
            </div>
          ) : (
            <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              {/* Always mounted so the YouTube iframe survives switching mobile tabs — only hidden via CSS */}
              <div className="col" style={{ gap: 14, display: mobileTab === 'player' ? 'flex' : 'none' }}>
                <Player {...playerProps} />
                <ReactionBar />
                <CrewStrip onUpdateUserRole={updateUserRole} onRenameMe={renameSelf} />
              </div>
              {mobileTab === 'queue' && (
                <div style={{ minHeight: 0, flex: 1 }}>
                  <Queue {...queueProps} discover={discoverEl} />
                </div>
              )}
              {mobileTab === 'chat' && (
                <div style={{ minHeight: 0, flex: 1 }}>
                  <Chat {...chatProps} />
                </div>
              )}
            </div>
          )}
        </div>

        {isMobile && mobileTab !== 'player' && (
          <MiniPlayer onPlayPause={handlePlayPause} onExpand={() => setMobileTab('player')} />
        )}

        {isMobile && (
          <MobileNav
            activeTab={mobileTab}
            setActiveTab={handleChatTabSwitch}
            unreadChatCount={unreadChatCount}
          />
        )}

        {showSettings && (
          <SettingsModal
            onClose={() => setShowSettings(false)}
            onUpdateDefaultRole={updateDefaultRole}
            onUpdatePrivacy={updatePrivacy}
          />
        )}
        {previewImage && (
          <ImagePreviewModal imageUrl={previewImage} onClose={() => setPreviewImage(null)} />
        )}

        {(session?.status === 'active' || sudokuSession?.status === 'active') && (
          <button
            className="pop wobble flex items-center gap-3"
            onClick={() => {
              if (sudokuSession?.status === 'active') {
                setActiveGameId(sudokuSession.id);
                setActiveGameType('sudoku');
              } else if (session) {
                setActiveGameId(session.id);
                setActiveGameType('minesweeper');
              }
            }}
            style={{
              position: 'fixed',
              right: isMobile ? 16 : 24,
              bottom: isMobile ? (mobileTab === 'player' ? 92 : 164) : 24,
              zIndex: 180,
              padding: '10px 14px',
              background: 'var(--panel)',
              color: 'var(--ink)',
              border: '3px solid var(--outline)',
              borderRadius: 14,
              boxShadow: '5px 5px 0 var(--shadow)',
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <span style={{ fontSize: 20 }}>🎮</span>
            <span className="col" style={{ gap: 2 }}>
              <span className="display" style={{ fontSize: 13 }}>Active Game</span>
              <span className="mono" style={{ fontSize: 11 }}>
                {sudokuSession?.status === 'active'
                  ? `Sudoku Race · Match #${sudokuSession.match_number ?? 1}`
                  : `Minesweeper · Match #${session?.match_number ?? 1}`}
              </span>
            </span>
          </button>
        )}

        {showGameCreate && (
          <GameCreateModal gameType={pendingGameType} onClose={() => setShowGameCreate(false)} onCreateGame={handleCreateGame} />
        )}

        {activeGameId && activeGameType === 'minesweeper' && session && (
          <Modal onClose={() => setActiveGameId(null)} label="Minesweeper" zIndex={1000}>
              {board && (
                <MinesweeperBoard
                  board={board}
                  myTurn={myTurn && !session.loser_id && session.status === 'active'}
                  currentTurnUser={gameUsernames[session.current_turn_index] ?? ''}
                  currentTurnStartedAt={session.current_turn_started_at ?? null}
                  players={gameUsernames}
                  matchNumber={session.match_number ?? 1}
                  scores={session.scores ?? []}
                  loserUserId={session.loser_id ?? null}
                  onReveal={(r, c) => makeMove(r, c, 'reveal')}
                  onFlag={(r, c) => makeMove(r, c, 'flag')}
                  gameOver={session.loser_id ? {
                    won: session.loser_id !== currentUser?.user_id,
                    message: `${gamePlayers.find(p => p.user_id === session.loser_id)?.username ?? 'Someone'} hit a mine.`,
                  } : null}
                  onPlayAgain={() => playAgain(session.id)}
                  onFinish={() => {
                    finishSession(session.id);
                    setActiveGameId(null);
                    handleSendChat(undefined, 'game_summary', {
                      id: session.id,
                      game_type: 'minesweeper',
                      level: session.level,
                      scores: session.scores ?? [],
                    });
                  }}
                  onClose={() => setActiveGameId(null)}
                />
              )}
          </Modal>
        )}

        {activeGameId && activeGameType === 'sudoku' && sudokuSession && (
          <Modal onClose={() => setActiveGameId(null)} label="Sudoku race" zIndex={1000}>
              {sudokuGrid && (
                <SudokuBoard
                  grid={sudokuGrid}
                  scores={sudokuScores}
                  matchNumber={sudokuSession.match_number ?? 1}
                  currentUserId={currentUser?.user_id ?? ''}
                  playerColors={sudokuPlayerColors}
                  onSubmitCell={submitCell}
                  gameOver={sudokuSession.winner_id ? {
                    won: sudokuSession.winner_id === currentUser?.user_id,
                    winnerUsername: sudokuScores.find(s => s.user_id === sudokuSession.winner_id)?.username,
                  } : null}
                  onPlayAgain={() => playSudokuAgain(sudokuSession.id)}
                  onFinish={() => {
                    finishSudokuSession(sudokuSession.id);
                    setActiveGameId(null);
                    handleSendChat(undefined, 'game_summary', {
                      id: sudokuSession.id,
                      game_type: 'sudoku',
                      level: sudokuSession.level,
                      scores: sudokuScores,
                    });
                  }}
                  onClose={() => setActiveGameId(null)}
                />
              )}
          </Modal>
        )}

        {/* Chat toast */}
        {chatToast && (
          <div
            className="pop wobble popin"
            style={{
              position: 'fixed', bottom: isMobile ? 164 : 20, right: 20, zIndex: 250,
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '10px 14px', cursor: 'pointer', maxWidth: 300,
            }}
            onClick={() => {
              setChatToast(null);
              setUnreadChatCount(0);
              handleChatTabSwitch('chat');
            }}
          >
            <div style={{
              width: 32, height: 32, borderRadius: '50%', flexShrink: 0,
              background: chatToast.color, border: '2px solid var(--outline)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontWeight: 700, color: 'var(--on-pop)', fontSize: 14,
            }}>
              {chatToast.username.charAt(0).toUpperCase()}
            </div>
            <div style={{ overflow: 'hidden', flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 12 }}>{chatToast.username}</div>
              <div style={{ fontSize: 12, color: 'var(--ink-soft)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {chatToast.message}
              </div>
            </div>
            <button
              aria-label="Dismiss message preview"
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-dim)', flexShrink: 0, width: 36, height: 36 }}
              onClick={(e) => { e.stopPropagation(); setChatToast(null); }}
            >✕</button>
          </div>
        )}
      </div>
    </RoomProvider>
  );
}
