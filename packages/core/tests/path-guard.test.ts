import { describe, expect, it } from 'vitest';
import { isWithinPath } from '../src/fs/path-guard';

describe('isWithinPath', () => {
  it('普通子路径判为内部', () => {
    expect(isWithinPath('/w/wiki', '/w/wiki/a.md', 'linux')).toBe(true);
    expect(isWithinPath('C:/w/wiki', 'C:/w/wiki/topics/a.md', 'win32')).toBe(true);
  });

  it('相等路径判为内部', () => {
    expect(isWithinPath('/w/wiki', '/w/wiki', 'linux')).toBe(true);
  });

  it('兄弟目录前缀不能骗过检查', () => {
    // startsWith 的经典误报：wiki-evil 以 wiki 开头。
    expect(isWithinPath('C:/w/wiki', 'C:/w/wiki-evil/a.md', 'win32')).toBe(false);
    expect(isWithinPath('/w/wiki', '/w/wiki-evil/a.md', 'linux')).toBe(false);
  });

  it('.. 归一化后越界判为外部', () => {
    expect(isWithinPath('C:/w/wiki', 'C:/w/wiki/../sources/secret.md', 'win32')).toBe(false);
    expect(isWithinPath('/w/wiki', '/w/wiki/../../etc/passwd', 'linux')).toBe(false);
  });

  it('Windows 大小写不敏感视为同一目录', () => {
    expect(isWithinPath('C:/w/wiki', 'C:/W/WIKI/a.md', 'win32')).toBe(true);
    expect(isWithinPath('c:/w/wiki', 'C:/w/wiki/a.md', 'win32')).toBe(true);
  });

  it('Linux 大小写敏感', () => {
    expect(isWithinPath('/w/wiki', '/W/wiki/a.md', 'linux')).toBe(false);
  });

  it('混合斜杠与盘符差异被归一', () => {
    expect(isWithinPath('C:/w/wiki', 'C:\\w\\wiki\\a.md', 'win32')).toBe(true);
    expect(isWithinPath('C:/w', 'C:/w/wiki/a.md', 'win32')).toBe(true);
  });
});
