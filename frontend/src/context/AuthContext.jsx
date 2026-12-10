import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '../services/api.js';

const AuthContext = createContext(null);

function readSavedUser() {
  const savedUser = localStorage.getItem('campus_user');
  if (!savedUser) return null;
  try {
    return JSON.parse(savedUser);
  } catch {
    localStorage.removeItem('campus_user');
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => readSavedUser());
  const loading = false;

  useEffect(() => {
    const onUserUpdated = () => {
      setUser(readSavedUser());
    };
    window.addEventListener('campus_user_updated', onUserUpdated);
    return () => window.removeEventListener('campus_user_updated', onUserUpdated);
  }, []);

  const login = (userProfile) => {
    localStorage.setItem('campus_user', JSON.stringify(userProfile));
    setUser(userProfile);
  };

  const updateUser = (userProfile) => {
    localStorage.setItem('campus_user', JSON.stringify(userProfile));
    setUser(userProfile);
  };

  const logout = async () => {
    try {
      if (localStorage.getItem('campus_token')) await api.post('/auth/logout');
    } catch {
      // Always clear the local session even if the server cannot be reached.
    } finally {
      localStorage.removeItem('campus_user');
      localStorage.removeItem('campus_token');
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, updateUser, logout, isAuthenticated: !!user }}>
      {!loading && children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
