import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { authEndpoints } from "../../services/auth.service";
import { AUTH_EXPIRED_EVENT } from "../../services/authFailure";

import { clearSession } from "../../session";

import useApi from "../../hooks/useApi";

import { AuthContext } from "./useAuth";

export const AuthProvider = ({ children }) => {
  const { loading, callApi } = useApi({ authLoading: true });

  const [user, setUser] = useState(null);
  const restoreRequest = useRef(null);
  const authLoading = loading?.authLoading;

  const login = useCallback((userData) => {
    setUser(userData);
  }, []);

  const updateUser = useCallback((userId, changes) => {
    setUser((current) => current?.id === userId ? { ...current, ...changes } : current);
  }, []);

  const clearAuthentication = useCallback(() => {
    restoreRequest.current?.abort();
    clearSession();
    setUser(null);
  }, []);

  const logout = useCallback(async () => {
    await callApi("loggingOut", authEndpoints.logout, {
      onSuccess: clearAuthentication,
    });
  }, [callApi, clearAuthentication]);

  useEffect(() => {
    const controller = new AbortController();
    restoreRequest.current = controller;
    const { signal } = controller;
    callApi("authLoading", () => authEndpoints.session(signal), {
      log: false,
      onSuccess: (res) => {
        if (signal.aborted) return;
        const user = res?.data?.user ?? null;
        setUser(user);
      },
      onError: (error) => {
        if (!signal.aborted && error?.statusCode === 401) setUser(null);
      },
    });
    return () => controller.abort();
  }, [callApi]);

  useEffect(() => {
    const handleAuthExpired = () => {
      setUser(null);
    };

    globalThis.addEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
    return () =>
      globalThis.removeEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
  }, []);

  const value = useMemo(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      login,
      updateUser,
      logout,
      clearAuthentication,
      authLoading,
    }),
    [authLoading, clearAuthentication, login, logout, updateUser, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
