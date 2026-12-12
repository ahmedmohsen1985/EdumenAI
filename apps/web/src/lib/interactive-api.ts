import type {
  FinishInteractiveRequest,
  InteractiveAttemptResponse,
  RetryInteractiveRequest,
  SubmitInteractiveRequest
} from '@edumenai/shared';
import { apiFetch, getApiUrl } from './api';

interface ApiEnvelope<T> {
  success?: boolean;
  data?: T;
}

function unwrap<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in payload &&
    (payload as ApiEnvelope<T>).data !== undefined
  ) {
    return (payload as ApiEnvelope<T>).data as T;
  }
  return payload as T;
}

export function getExerciseAudioUrl(assetId: string): string {
  return getApiUrl(`/api/exercises/audio/${encodeURIComponent(assetId)}`);
}

export async function submitInteractiveAttempt(
  code: string,
  payload: SubmitInteractiveRequest
): Promise<InteractiveAttemptResponse> {
  const res = await apiFetch<unknown>(
    `/api/exercises/${encodeURIComponent(code)}/interactive/submit`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 240_000
    }
  );
  return unwrap<InteractiveAttemptResponse>(res);
}

export async function retryInteractiveInference(
  code: string,
  payload: RetryInteractiveRequest
): Promise<InteractiveAttemptResponse> {
  const res = await apiFetch<unknown>(
    `/api/exercises/${encodeURIComponent(code)}/interactive/retry`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 180_000
    }
  );
  return unwrap<InteractiveAttemptResponse>(res);
}

export async function finishInteractiveAttempt(
  code: string,
  payload: FinishInteractiveRequest
): Promise<InteractiveAttemptResponse> {
  const res = await apiFetch<unknown>(
    `/api/exercises/${encodeURIComponent(code)}/interactive/finish`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 60_000
    }
  );
  return unwrap<InteractiveAttemptResponse>(res);
}

export async function fetchInteractiveAttemptState(
  code: string,
  submissionId: string
): Promise<InteractiveAttemptResponse> {
  const res = await apiFetch<unknown>(
    `/api/exercises/${encodeURIComponent(code)}/interactive/${encodeURIComponent(submissionId)}`
  );
  return unwrap<InteractiveAttemptResponse>(res);
}
