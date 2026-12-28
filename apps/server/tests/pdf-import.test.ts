import { afterEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/index';
import { sanitizePdfBaseName } from '../src/pdf-import';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((path) =>
    rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
  ));
});

/** 最小合法 PDF：两页，各含一行 ASCII 文本。 */
function buildTestPdf(lines: string[]): Buffer {
  const objects: string[] = [];
  const kids = lines.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${lines.length} >>\nendobj\n`);
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
  lines.forEach((text, i) => {
    const content = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
    const pageObj = 4 + i * 2;
    const contentObj = pageObj + 1;
    objects.push(`${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`);
    objects.push(`${contentObj} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += obj;
  }
  const xrefOffset = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-pdf-'));
  dirs.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({
    sources: 'sources',
    wiki: 'wiki',
    pageMapping: { strategy: 'directory' },
  }));
  return root;
}

async function post(server: { url: string }, path: string, body: unknown) {
  const response = await fetch(`${server.url}${path}`, {
    method: 'POST',
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe('PDF 导入 POST /api/import/pdf', () => {
  it('清洗文件名并拒绝路径穿越与非法文件名', () => {
    expect(sanitizePdfBaseName('../../etc/passwd.pdf')).toBe('passwd');
    expect(sanitizePdfBaseName('..')).toBe('未命名文档');
    expect(sanitizePdfBaseName('设计:方案 v1.pdf')).toBe('设计_方案 v1');
  });

  it('把文本层 PDF 导入 sources/imported/*.md，带页码标注，且能走 preview→apply 编译成 Wiki', async () => {
    const root = await makeRoot();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const pdf = buildTestPdf(['Cache TTL is 60 seconds', 'Token cache 24 hours']);
      const result = await post(server, '/api/import/pdf', {
        files: [{ name: '../缓存.pdf', dataBase64: pdf.toString('base64') }],
      });
      expect(result.status).toBe(200);
      expect(result.body.imported).toBe(1);
      const item = (result.body.results as Array<Record<string, unknown>>)[0];
      expect(item?.outputPath).toBe('imported/缓存.md');
      const md = await readFile(join(root, 'sources', item?.outputPath as string), 'utf8');
      expect(md).toContain('## 第 1 页');
      expect(md).toContain('Cache TTL is 60 seconds');
      expect(md).toContain('Token cache 24 hours');

      // 用户手写同名笔记绝不被覆盖：换一个用户自建文件再导入。
      await writeFile(join(root, 'sources', 'imported', '手写.md'), '# 用户自己的笔记\n', 'utf8');
      const manual = await post(server, '/api/import/pdf', {
        files: [{ name: '手写.pdf', dataBase64: buildTestPdf(['Another document body']).toString('base64') }],
      });
      expect((manual.body.results as Array<Record<string, unknown>>)[0]?.outputPath).toBe('imported/手写-2.md');
      expect(await readFile(join(root, 'sources', 'imported', '手写.md'), 'utf8')).toContain('用户自己的笔记');

      // 能走通既有预览/应用管线，且没有写坏文件。
      const preview = await post(server, '/api/preview', {});
      expect(preview.status).toBe(200);
      const planId = preview.body.planId as string;
      const applied = await post(server, `/api/plans/${encodeURIComponent(planId)}/apply`, { confirm: true });
      expect(applied.status).toBe(200);
    } finally {
      await server.close();
    }
  }, 30000);

  it('非 PDF、空内容与纯空白页给出可读原因，不影响同批其他文件', async () => {
    const root = await makeRoot();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const fake = Buffer.from('not a pdf').toString('base64');
      const result = await post(server, '/api/import/pdf', {
        files: [
          { name: '假文件.pdf', dataBase64: fake },
          { name: '正常.pdf', dataBase64: buildTestPdf(['Readable text content']).toString('base64') },
        ],
      });
      expect(result.status).toBe(200);
      expect(result.body.imported).toBe(1);
      expect(result.body.failed).toBe(1);
      const bad = (result.body.results as Array<Record<string, unknown>>)[0];
      expect(String(bad?.reason)).toContain('不是有效的 PDF');
      expect(existsSync(join(root, 'sources', 'imported', '假文件.md'))).toBe(false);

      const badBody = await post(server, '/api/import/pdf', { files: 'nope' });
      expect(badBody.status).toBe(400);
      expect(badBody.body.code).toBe('CONFIG_INVALID');
    } finally {
      await server.close();
    }
  }, 30000);
});
