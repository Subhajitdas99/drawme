import { useState } from "react";
import LoginForm from "./LoginForm";
import SignupForm from "./SignupForm";

export default function AuthModal({ isOpen, onClose }) {
  const [mode, setMode] = useState("login");

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-md p-4">
        <div className="bg-white rounded-2xl p-6 shadow-2xl border border-purple-100">
          <div className="flex items-center justify-between mb-6">
            <h2 className="font-bold text-lg">
              {mode === "login" ? "Sign In" : "Create Account"}
            </h2>
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-gray-600"
              aria-label="Close"
            >
              ✕
            </button>
          </div>

          {mode === "login" ? (
            <LoginForm onClose={onClose} />
          ) : (
            <SignupForm onClose={onClose} />
          )}

          <div className="mt-4 border-t border-gray-100 pt-4 text-center">
            <p className="text-xs text-gray-500">
              {mode === "login"
                ? "Don't have an account?"
                : "Already have an account?"}
            </p>
            <button
              onClick={() => setMode(mode === "login" ? "signup" : "login")}
              className="text-violet-600 hover:text-violet-700 font-medium underline mt-1"
            >
              {mode === "login" ? "Sign up" : "Sign in"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
