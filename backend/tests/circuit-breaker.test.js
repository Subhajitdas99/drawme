// Circuit Breaker Tests for Pollinations Adapter
// Tests the circuit breaker state machine and behavior

process.env.DATABASE_PATH = ":memory:";
process.env.JWT_SECRET = "test-secret-key-that-is-at-least-32-chars-long";
process.env.NODE_ENV = "test";
process.env.POLLINATIONS_API_KEY = "test-key";
process.env.POLLINATIONS_IMAGE_BASE = "https://gen.pollinations.ai";
process.env.POLLINATIONS_TEXT_BASE = "https://text.pollinations.ai";

const {
  generateImage,
  getSuggestions,
  normalizeError,
  circuitBreakerState,
  circuitBreakerCheck,
  circuitBreakerRecordSuccess,
  circuitBreakerRecordFailure,
  CIRCUIT_BREAKER_THRESHOLD,
  CIRCUIT_BREAKER_TIMEOUT_MS,
  CIRCUIT_BREAKER_SUCCESS_THRESHOLD,
} = require("../services/pollinationsAdapter");

describe("Circuit Breaker", () => {
  beforeEach(() => {
    // Reset circuit breaker state before each test
    circuitBreakerState.failures = 0;
    circuitBreakerState.lastFailureTime = 0;
    circuitBreakerState.state = "closed";
    circuitBreakerState.halfOpenSuccesses = 0;
  });

  describe("Initial State", () => {
    test("starts in closed state with zero failures", () => {
      expect(circuitBreakerState.state).toBe("closed");
      expect(circuitBreakerState.failures).toBe(0);
      expect(circuitBreakerState.halfOpenSuccesses).toBe(0);
    });
  });

  describe("Failure Threshold Opens Circuit", () => {
    test("closes after CIRCUIT_BREAKER_THRESHOLD failures", async () => {
      // Manually record failures
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        circuitBreakerRecordFailure();
      }

      // Circuit should now be open
      expect(circuitBreakerState.state).toBe("open");
      expect(circuitBreakerState.failures).toBe(CIRCUIT_BREAKER_THRESHOLD);
    });
  });

  describe("Requests Rejected While Open", () => {
    test("rejects requests when circuit is open", async () => {
      // Manually open the circuit
      circuitBreakerState.state = "open";
      circuitBreakerState.lastFailureTime = Date.now();

      // Check that circuit breaker throws
      expect(() => circuitBreakerCheck()).toThrow(
        "AI service temporarily unavailable (circuit breaker open)."
      );
    });
  });

  describe("Circuit Transitions to Half-Open After Cooldown", () => {
    test("transitions to half-open after CIRCUIT_BREAKER_TIMEOUT_MS", async () => {
      // Open the circuit with an old failure time
      circuitBreakerState.state = "open";
      circuitBreakerState.lastFailureTime = Date.now() - 60000 - 1000; // 60s + 1s ago

      // Circuit should transition to half-open
      circuitBreakerCheck();

      expect(circuitBreakerState.state).toBe("half-open");
      expect(circuitBreakerState.halfOpenSuccesses).toBe(0);
    });
  });

  describe("Half-Open Success Closes Circuit", () => {
    test("closes circuit after CIRCUIT_BREAKER_SUCCESS_THRESHOLD successes in half-open", async () => {
      circuitBreakerState.state = "half-open";
      circuitBreakerState.halfOpenSuccesses = 0;
      circuitBreakerState.failures = 5;

      // Record first success
      circuitBreakerRecordSuccess();
      expect(circuitBreakerState.state).toBe("half-open");
      expect(circuitBreakerState.halfOpenSuccesses).toBe(1);

      // Record second success - should close
      circuitBreakerRecordSuccess();
      expect(circuitBreakerState.state).toBe("closed");
      expect(circuitBreakerState.failures).toBe(0);
      expect(circuitBreakerState.halfOpenSuccesses).toBe(0);
    });
  });

  describe("Failed Half-Open Request Reopens Circuit", () => {
    test("reopens circuit on failure in half-open state", async () => {
      circuitBreakerState.state = "half-open";
      circuitBreakerState.halfOpenSuccesses = 1;
      circuitBreakerState.failures = 5;

      circuitBreakerRecordFailure();

      expect(circuitBreakerState.state).toBe("open");
      expect(circuitBreakerState.halfOpenSuccesses).toBe(0);
      expect(circuitBreakerState.failures).toBe(6);
    });
  });

  describe("Concurrent Requests Safety", () => {
    test("concurrent requests don't incorrectly close circuit", async () => {
      circuitBreakerState.state = "half-open";
      circuitBreakerState.halfOpenSuccesses = 0;
      circuitBreakerState.failures = 5;

      // Simulate concurrent successes
      circuitBreakerRecordSuccess();
      circuitBreakerRecordSuccess();

      // Should close after exactly 2 successes
      expect(circuitBreakerState.state).toBe("closed");
      expect(circuitBreakerState.halfOpenSuccesses).toBe(0);
    });
  });

  describe("Circuit State Resets", () => {
    test("circuit state resets safely after successful recovery", async () => {
      // Open the circuit
      circuitBreakerState.state = "open";
      circuitBreakerState.failures = 5;
      circuitBreakerState.lastFailureTime = Date.now() - 60000 - 1000; // 60s + 1s ago

      // Simulate recovery through half-open
      circuitBreakerCheck(); // Should transition to half-open
      circuitBreakerRecordSuccess();
      circuitBreakerRecordSuccess();

      // Should be closed
      expect(circuitBreakerState.state).toBe("closed");
      expect(circuitBreakerState.failures).toBe(0);
      expect(circuitBreakerState.halfOpenSuccesses).toBe(0);
    });
  });

  describe("Circuit Breaker Configuration Constants", () => {
    test("uses correct threshold values", () => {
      expect(CIRCUIT_BREAKER_THRESHOLD).toBe(5);
      expect(CIRCUIT_BREAKER_TIMEOUT_MS).toBe(60000);
      expect(CIRCUIT_BREAKER_SUCCESS_THRESHOLD).toBe(2);
    });
  });
});