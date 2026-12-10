export type MemoryCategory =
  | 'coding_preference'
  | 'project_context'
  | 'tech_stack'
  | 'personal_info'
  | 'workflow'
  | 'constraint'
  | 'goal'
  | 'general';

export type SourcePlatform =
  | 'chatgpt'
  | 'claude'
  | 'gemini'
  | 'manual'
  | 'unknown';

export type RefinementMode = 'balanced' | 'detailed' | 'minimal';

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  coding_preference: 'Coding Preference',
  project_context: 'Project Context',
  tech_stack: 'Tech Stack',
  personal_info: 'Personal Info',
  workflow: 'Workflow',
  constraint: 'Constraint',
  goal: 'Goal',
  general: 'General',
};

export const SOURCE_PLATFORM_LABELS: Record<SourcePlatform, string> = {
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Gemini',
  manual: 'Manual',
  unknown: 'Unknown',
};

export const REFINEMENT_MODE_LABELS: Record<RefinementMode, string> = {
  balanced: 'Balanced',
  detailed: 'Detailed',
  minimal: 'Minimal',
};

export interface ApiErrorDetail {
  detail?: string;
}

export interface HealthResponse {
  status: string;
  total_memories: number;
  model: string;
  llm_configured: boolean;
}

export interface RetrievedMemory {
  id: string;
  content: string;
  category: MemoryCategory;
  source_platform: SourcePlatform;
  confidence: number;
  distance: number | null;
  relevance_score: number;
  created_at: string | null;
}

export interface RefineRequest {
  prompt: string;
  top_k?: number;
  mode?: RefinementMode;
  categories?: string[];
}

export interface RefineResponse {
  original_prompt: string;
  optimized_prompt: string;
  mode: RefinementMode;
  retrieved_memories: RetrievedMemory[];
  memories_used: number;
  retrieved_context: string[];
  fallback_used: boolean;
}

export interface MemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  source_platform: SourcePlatform;
  source_url: string;
  confidence: number;
  source: string;
  created_at: string;
  updated_at?: string | null;
}

export interface IngestRequest {
  user_prompt: string;
  llm_response: string;
  source_url: string;
}

export interface IngestResponse {
  facts_stored: string[];
  memories_stored: MemoryItem[];
  skipped_duplicates: number;
  skipped_low_confidence: number;
  skipped_sensitive?: number;
  status: string;
}

export interface MemoryCreateRequest {
  content: string;
  category?: MemoryCategory;
  source_platform?: SourcePlatform;
  source_url?: string;
  confidence?: number;
  source?: string;
}

export interface MemoryUpdateRequest {
  content?: string;
  category?: MemoryCategory;
}

export interface MemoryListParams {
  limit?: number;
  offset?: number;
  q?: string;
  category?: MemoryCategory;
  source_platform?: SourcePlatform;
}

export interface MemoryListResponse {
  memories: MemoryItem[];
  total: number;
}

export interface MemorySearchParams {
  q: string;
  category?: MemoryCategory;
  source_platform?: SourcePlatform;
  limit?: number;
}

export interface MemorySearchResponse {
  memories: MemoryItem[];
  total: number;
  query: string;
}

export interface MemoryDeleteResponse {
  deleted_id: string;
  status: string;
}

export interface BulkDeleteRequest {
  ids: string[];
}

export interface BulkDeleteResponse {
  deleted_ids: string[];
  not_found_ids: string[];
  deleted_count: number;
}

export interface ClearMemoriesResponse {
  deleted_count: number;
  status: string;
}

export interface MemoryStatsResponse {
  total_memories: number;
  recent_24h: number;
  recent_7d: number;
  by_category: Record<string, number>;
  by_platform: Record<string, number>;
  last_memory_at: string | null;
}

export interface BackendSettingsResponse {
  default_refine_mode: RefinementMode;
  retrieval_top_k: number;
  retrieval_min_relevance_score: number;
  retrieval_max_context_chars: number;
  ingest_min_confidence: number;
  ingest_max_facts_per_turn: number;
}

export interface BackendSettingsUpdateRequest {
  default_refine_mode?: RefinementMode;
  retrieval_top_k?: number;
  retrieval_min_relevance_score?: number;
  retrieval_max_context_chars?: number;
  ingest_min_confidence?: number;
  ingest_max_facts_per_turn?: number;
}