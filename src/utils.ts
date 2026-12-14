/**
 * utils.ts — 공통 유틸리티 모듈
 *
 * 스케치 경로 추론, 빌드 경로 계산, HTML 이스케이프 등
 * 여러 모듈에서 공통으로 사용하는 순수 헬퍼 함수를 제공합니다.
 */
import * as vscode from 'vscode';
import * as path from 'path';

/**
 * 현재 컨텍스트에서 스케치 디렉토리 경로를 추론합니다.
 * 활성 에디터가 .ino 파일이면 해당 파일의 디렉토리를, 아니면 첫 번째 워크스페이스 폴더를 반환합니다.
 * @param requireIno true면 .ino 파일인 경우에만 활성 에디터 경로를 사용합니다 (기본값: true).
 */
export function getSketchPath(requireIno = true): string | undefined {
    const activeEditor = vscode.window.activeTextEditor;
    if (activeEditor) {
        const fileName = activeEditor.document.fileName;
        if (!requireIno || fileName.endsWith('.ino')) {
            return path.dirname(fileName);
        }
    }

    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (workspaceFolders && workspaceFolders.length > 0) {
        return workspaceFolders[0].uri.fsPath;
    }

    return undefined;
}

/**
 * 컴파일 및 업로드에 공통으로 사용하는 빌드 출력 경로(.vscode/build)를 반환합니다.
 */
export function getBuildPath(sketchPath: string): string {
    const workspaceFolders = vscode.workspace.workspaceFolders;
    const workspacePath =
        workspaceFolders && workspaceFolders.length > 0
            ? workspaceFolders[0].uri.fsPath
            : sketchPath;
    return path.join(workspacePath, '.vscode', 'build');
}

/**
 * Webview HTML 삽입 시 XSS 방지를 위해 특수 문자를 이스케이프합니다.
 */
export function escapeHtml(unsafe: string): string {
    return unsafe
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
