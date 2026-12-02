import { useState, useEffect, useCallback, useRef } from 'react';
import { getOrCreateUser, updateLocalUsername } from '@/lib/names';
import type { Room, UserRole } from '@/lib/types';

type CurrentUser = ReturnType<typeof getOrCreateUser>;

interface UseIdentityProps {
  initialRoom: Room;
  room: Room;
  setRoom: React.Dispatch<React.SetStateAction<Room>>;
  broadcast: (event: string, payload: Record<string, unknown>) => void;
  onShowExtensionPopup: () => void;
}

export function useIdentity({
  initialRoom,
  room,
  broadcast,
  onShowExtensionPopup,
}: UseIdentityProps) {
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [myRole, setMyRole] = useState<UserRole>('dj');
  const [isAdmin, setIsAdmin] = useState(false);
  const [editingUsername, setEditingUsername] = useState(false);
  const [newUsername, setNewUsername] = useState('');

  const currentUserRef = useRef<CurrentUser | null>(null);
  const myRoleRef = useRef<UserRole>('dj');

  // Keep refs in sync
  useEffect(() => { currentUserRef.current = currentUser; }, [currentUser]);
  useEffect(() => { myRoleRef.current = myRole; }, [myRole]);

  // Initialize user identity from localStorage
  useEffect(() => {
    const user = getOrCreateUser();
    setCurrentUser(user);

    if (user?.isNew) {
      onShowExtensionPopup();
    }

    let cancelled = false;
    fetch(`/api/rooms/${initialRoom.slug}/admin`, { cache: 'no-store' })
      .then((res) => res.json()).then((data) => { if (!cancelled) setIsAdmin(data.admin === true); })
      .catch(() => { if (!cancelled) setIsAdmin(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRoom.slug]);

  // Re-resolve role when room settings change (admin updated roles)
  useEffect(() => {
    if (!currentUser) return;
    if (isAdmin) { setMyRole('admin'); return; }
    const userRoles = room.user_roles || {};
    const defaultRole = room.default_role || 'dj';
    const assigned = userRoles[currentUser.user_id] || defaultRole;
    setMyRole(assigned === 'admin' ? 'dj' : assigned as UserRole);
  }, [room, currentUser, isAdmin]);


  const handleUsernameChange = useCallback(async () => {
    if (!currentUser) return;
    const trimmed = newUsername.trim();
    if (!trimmed || trimmed === currentUser.username) {
      setEditingUsername(false);
      return;
    }

    const oldUsername = currentUser.username;
    const updated = updateLocalUsername(trimmed);
    if (updated) {
      setCurrentUser(updated);
      broadcast('username_changed', {
        user_id: currentUser.user_id,
        old_username: oldUsername,
        new_username: trimmed,
      });
    }
    setEditingUsername(false);
  }, [currentUser, newUsername, broadcast]);

  const renameSelf = useCallback((name: string) => {
    if (!currentUser) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed === currentUser.username) return;
    const oldUsername = currentUser.username;
    const updated = updateLocalUsername(trimmed);
    if (updated) {
      setCurrentUser(updated);
      broadcast('username_changed', {
        user_id: currentUser.user_id,
        old_username: oldUsername,
        new_username: trimmed,
      });
    }
  }, [currentUser, broadcast]);

  return {
    currentUser,
    setCurrentUser,
    currentUserRef,
    myRole,
    setIsAdmin,
    myRoleRef,
    editingUsername,
    setEditingUsername,
    newUsername,
    setNewUsername,
    handleUsernameChange,
    renameSelf,
  };
}
