export interface AiModelSpec {
  id: string;
  name: string;
  fileName: string;
  url: string;
  /** The exact size of the file; a download of any other size is thrown away. */
  sizeBytes: number;
  license: string;
}

export const AI_MODEL: AiModelSpec = {
  id: 'qwen3-0.6b-q4',
  name: 'Qwen3 0.6B',
  fileName: 'Qwen3-0.6B-Q4_K_M.gguf',
  url: 'https://huggingface.co/unsloth/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf',
  sizeBytes: 396_705_472,
  license: 'Apache-2.0',
};

/** The first four bytes of every model file of this kind. */
export const GGUF_MAGIC = [0x47, 0x47, 0x55, 0x46] as const;

/** A finished download is kept only when it is exactly the expected size and starts with the right four bytes. */
export function isValidModelFile(sizeBytes: number, firstBytes: Uint8Array, spec: AiModelSpec = AI_MODEL): boolean {
  return sizeBytes === spec.sizeBytes && GGUF_MAGIC.every((byte, index) => firstBytes[index] === byte);
}

export const megabytes = (bytes: number): string => `${Math.round(bytes / 1_048_576)} MB`;
