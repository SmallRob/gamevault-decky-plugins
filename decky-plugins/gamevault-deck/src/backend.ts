/**
 * Python 后端 callable 面（与 main.py 一一对应）。
 */
import { callable } from "@decky/api";

export interface EnvResult {
  ok: boolean;
  home: string;
  steam_root: string;
  platform: string;
  error: string;
}

export interface FetchResult {
  ok: boolean;
  status: number;
  body: string;
  url: string;
  error: string;
}

export interface CollectionsResult {
  ok: boolean;
  root: string;
  files: Array<{ dir: string; mtime: number; content: string }>;
  error: string;
}

export interface OpResult {
  ok: boolean;
  error: string;
}

export const getEnv = callable<[], EnvResult>("get_env");
export const fetchUrl = callable<[url: string], FetchResult>("fetch_url");
export const readCollections = callable<[], CollectionsResult>("read_collections");
export const launchGame = callable<[appid: string], OpResult>("launch_game");
export const stopGame = callable<[appid: string], OpResult>("stop_game");