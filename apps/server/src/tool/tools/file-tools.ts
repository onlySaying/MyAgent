import { Injectable } from '@nestjs/common';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { AgentSession } from '../../agent/agent-session.service.js';
import { AgentPaths } from '../../core/agent-paths.js';
import { AgentTool, ToolResult, type ToolKind } from '../agent-tool.js';

// 파일 Tool 네 개입니다. (교재 8.4절 ReadFile, ListFiles, WriteFile, EditFile)
// 모두 작업 폴더 안만 다루고(AgentPaths.resolveInside), 쓰는 Tool은 MyAgent 자신의 설정 폴더(.myagent)를 건드리지 않습니다.

const exists = async (p: string) => !!(await fs.stat(p).catch(() => null));
const isDir = async (p: string) => (await fs.stat(p).catch(() => null))?.isDirectory() ?? false;

// ── read_file ──

const ReadInput = z.object({ path: z.string().describe('File path relative to the workspace') });
const MAX_READ_CHARS = 50_000;

@Injectable()
export class ReadFileTool extends AgentTool<typeof ReadInput> {
  readonly name = 'read_file';
  readonly kind: ToolKind = 'read';
  readonly description = `Reads a text file in the workspace and returns its content.

- path is relative to the workspace (for example "docs/GameDesign.md").
- If you are not sure of the exact path, call list_files first.
- Very large files are cut off; the result says so at the end.
- Read a file before you change it with write_file or edit_file.`;
  readonly inputSchema = ReadInput;

  protected async run(args: z.infer<typeof ReadInput>, _s: AgentSession): Promise<ToolResult> {
    const full = AgentPaths.resolveInside(args.path);
    if (!full) return ToolResult.error(`Path is outside the workspace: ${args.path}`);
    if (!(await exists(full)) || (await isDir(full))) return ToolResult.error(`File not found: ${args.path}`);

    const content = await fs.readFile(full, 'utf8');
    if (content.length <= MAX_READ_CHARS) return ToolResult.success(content);
    return ToolResult.success(`${content.slice(0, MAX_READ_CHARS)}\n\n[Truncated: showing ${MAX_READ_CHARS} of ${content.length} characters]`);
  }
}

// ── list_files ──

const ListInput = z.object({
  path: z.string().optional().describe('Folder path relative to the workspace. Empty for the top of the workspace.'),
});

@Injectable()
export class ListFilesTool extends AgentTool<typeof ListInput> {
  readonly name = 'list_files';
  readonly kind: ToolKind = 'read';
  readonly description = `Lists the files and folders directly inside a workspace folder (not recursive).

- path is relative to the workspace. Leave it empty for the top of the workspace.
- Folder names end with "/". Hidden entries (starting with ".") are not shown.`;
  readonly inputSchema = ListInput;

  protected async run(args: z.infer<typeof ListInput>, _s: AgentSession): Promise<ToolResult> {
    const rel = args.path ?? '';
    const full = AgentPaths.resolveInside(rel);
    if (!full) return ToolResult.error(`Path is outside the workspace: ${rel}`);
    if (!(await isDir(full))) return ToolResult.error(`Folder not found: ${rel}`);

    const entries = (await fs.readdir(full, { withFileTypes: true })).filter((e) => !e.name.startsWith('.'));
    const dirs = entries.filter((e) => e.isDirectory()).map((e) => `${e.name}/`).sort();
    const files = entries.filter((e) => e.isFile()).map((e) => e.name).sort();
    const listing = [...dirs, ...files].join('\n');
    return ToolResult.success(listing || '(empty folder)');
  }
}

// ── write_file ──

const WriteInput = z.object({
  path: z.string().describe('File path relative to the workspace'),
  content: z.string().describe('The full content to write'),
});

@Injectable()
export class WriteFileTool extends AgentTool<typeof WriteInput> {
  readonly name = 'write_file';
  readonly kind: ToolKind = 'edit';
  readonly description = `Creates a text file in the workspace, or overwrites an existing one.

- path is relative to the workspace. Missing folders are created.
- Overwriting replaces the whole file. To change part of an existing file, use edit_file.
- Read an existing file before overwriting it.`;
  readonly inputSchema = WriteInput;

  protected async run(args: z.infer<typeof WriteInput>, _s: AgentSession): Promise<ToolResult> {
    const full = AgentPaths.resolveInside(args.path);
    if (!full) return ToolResult.error(`Path is outside the workspace: ${args.path}`);
    if (AgentPaths.isInConfigDir(full))
      return ToolResult.error(`Cannot write inside .myagent, MyAgent's own settings folder: ${args.path}. Ask the user to edit it by hand.`);
    if (await isDir(full)) return ToolResult.error(`A folder exists at this path: ${args.path}`);

    const existed = await exists(full);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, args.content, 'utf8');
    return ToolResult.success(`${existed ? 'Overwrote' : 'Created'} ${args.path} (${args.content.length} characters)`);
  }
}

// ── edit_file ──

const EditInput = z.object({
  path: z.string().describe('File path relative to the workspace'),
  old_string: z.string().describe('The exact text to replace. Must appear exactly once in the file.'),
  new_string: z.string().describe('The text to put in its place'),
});

@Injectable()
export class EditFileTool extends AgentTool<typeof EditInput> {
  // 정확히 한 곳의 글만 바꿉니다(Claude Code의 Edit와 같은 방식).
  // 파일 전체를 다시 쓰지 않아서 Token이 적게 들고, 엉뚱한 곳을 바꿀 위험도 적습니다.
  readonly name = 'edit_file';
  readonly kind: ToolKind = 'edit';
  readonly description = `Replaces exact text in a workspace file.

- old_string must match the file exactly (including spaces and line breaks)
  and must appear exactly once. Include enough surrounding lines to make it unique.
- new_string replaces it. Use an empty new_string to delete the text.
- Read the file with read_file before editing it.`;
  readonly inputSchema = EditInput;

  protected async run(args: z.infer<typeof EditInput>, _s: AgentSession): Promise<ToolResult> {
    const full = AgentPaths.resolveInside(args.path);
    if (!full) return ToolResult.error(`Path is outside the workspace: ${args.path}`);
    if (AgentPaths.isInConfigDir(full))
      return ToolResult.error(`Cannot write inside .myagent, MyAgent's own settings folder: ${args.path}. Ask the user to edit it by hand.`);
    if (!(await exists(full))) return ToolResult.error(`File not found: ${args.path}`);
    if (!args.old_string) return ToolResult.error('old_string is empty. To create or replace a whole file, use write_file.');

    const content = await fs.readFile(full, 'utf8');
    let oldString = args.old_string;
    let newString = args.new_string;
    if (content.includes('\r\n') && !oldString.includes('\r')) {
      // Windows에서 만든 파일(줄 끝 \r\n)인데 Model이 \n으로 보냈으면 줄 끝을 맞춥니다(교재 8.0절 CRLF와 LF).
      oldString = oldString.replaceAll('\n', '\r\n');
      newString = newString.replaceAll('\n', '\r\n');
    }

    const count = content.split(oldString).length - 1;
    if (count === 0) return ToolResult.error(`old_string was not found in ${args.path}. Read the file and copy the text exactly.`);
    if (count > 1) return ToolResult.error(`old_string appears ${count} times in ${args.path}. Include more surrounding text to make it unique.`);

    await fs.writeFile(full, content.replace(oldString, () => newString), 'utf8');
    // replace의 두 번째 인자를 함수로 주는 이유: 글 안의 $& 같은 특수 패턴이 치환 명령으로 해석되지 않게.
    return ToolResult.success(`Edited ${args.path}`);
  }
}
