import { createContext, useEffect, useState, useCallback } from "react";
import { authClient } from "../services/authClient.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [wallet, setWallet] = useState(null);

  useEffect(() => {
    let mounted = true;
    const loadUser = async () => {
      setLoading(true);
      try {
        const data = await authClient.me();
        if (mounted) {
          setUser(data.user || null);
          if (data.user) {
            try {
              const walletData = await authClient.getWallet();
              if (mounted) setWallet(walletData);
            } catch {
              // Wallet fetch failed, not critical
            }
          }
        }
      } catch {
        if (mounted) setUser(null);
      } finally {
        if (mounted) setLoading(false);
      }
    };
    loadUser();
    return () => {
      mounted = false;
    };
  }, []);

  const register = useCallback(async ({ email, password }) => {
    const data = await authClient.register({ email, password });
    setUser(data.user);
    try {
      const walletData = await authClient.getWallet();
      setWallet(walletData);
    } catch {
      // Wallet fetch failed, not critical
    }
    return data;
  }, []);

  const login = useCallback(async ({ email, password }) => {
    const data = await authClient.login({ email, password });
    setUser(data.user);
    try {
      const walletData = await authClient.getWallet();
      setWallet(walletData);
    } catch {
      // Wallet fetch failed, not critical
    }
    return data;
  }, []);

  const logout = useCallback(async () => {
    await authClient.logout();
    setUser(null);
    setWallet(null);
  }, []);

  const refreshWallet = useCallback(async () => {
    if (!user) return null;
    try {
      const walletData = await authClient.getWallet();
      setWallet(walletData);
      return walletData;
    } catch {
      return null;
    }
  }, [user]);

  const value = {
    user,
    loading,
    wallet,
    register,
    login,
    logout,
    refreshWallet,
    isAuthenticated: !!user,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export default AuthContext;
