import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { getSketchPath } from './utils';

const ARDUINO_CLANG_FORMAT = `---
Language: Cpp
BasedOnStyle: LLVM
IndentWidth: 2
TabWidth: 2
UseTab: Never
ColumnLimit: 120
AlignAfterOpenBracket: Align
AlignConsecutiveAssignments: false
AlignConsecutiveDeclarations: false
AlignEscapedNewlines: Right
AlignOperands: true
AlignTrailingComments: true
AllowAllParametersOfDeclarationOnNextLine: true
AllowShortBlocksOnASingleLine: false
AllowShortCaseLabelsOnASingleLine: false
AllowShortFunctionsOnASingleLine: Empty
AllowShortIfStatementsOnASingleLine: false
AllowShortLoopsOnASingleLine: false
AlwaysBreakAfterDefinitionReturnType: None
AlwaysBreakAfterReturnType: None
AlwaysBreakBeforeMultilineStrings: false
AlwaysBreakTemplateDeclarations: MultiLine
BinPackArguments: true
BinPackParameters: true
BreakBeforeBinaryOperators: NonAssignment
BreakBeforeBraces: Attach
BreakBeforeTernaryOperators: true
BreakConstructorInitializers: BeforeComma
BreakInheritanceList: BeforeComma
BreakStringLiterals: true
CompactNamespaces: false
ConstructorInitializerAllOnOneLineOrOnePerLine: false
ConstructorInitializerIndentWidth: 2
ContinuationIndentWidth: 2
Cpp11BracedListStyle: true
DerivePointerAlignment: false
DisableFormat: false
FixNamespaceComments: true
ForEachMacros:
  - foreach
  - Q_FOREACH
  - BOOST_FOREACH
IncludeBlocks: Preserve
IndentCaseLabels: true
IndentPPDirectives: None
IndentWrappedFunctionNames: false
KeepEmptyLinesAtTheStartOfBlocks: false
MaxEmptyLinesToKeep: 1
NamespaceIndentation: None
PointerAlignment: Right
ReflowComments: true
SortIncludes: true
SortUsingDeclarations: true
SpaceAfterCStyleCast: false
SpaceAfterTemplateKeyword: true
SpaceBeforeAssignmentOperators: true
SpaceBeforeParens: ControlStatements
SpaceInEmptyParentheses: false
SpacesBeforeTrailingComments: 2
SpacesInAngles: false
SpacesInContainerLiterals: true
SpacesInCStyleCastParentheses: false
SpacesInParentheses: false
SpacesInSquareBrackets: false
Standard: Auto
UseCRLF: false
...`;

/**
 * 워크스페이스에 아두이노 전용 .clang-format 파일을 생성합니다.
 */
export async function createClangFormat(): Promise<void> {
    const sketchPath = getSketchPath(false);
    if (!sketchPath) {
        vscode.window.showErrorMessage(vscode.l10n.t('Please open a folder containing a .ino file.'));
        return;
    }

    const wFolders = vscode.workspace.workspaceFolders;
    const workspacePath = wFolders && wFolders.length > 0 ? wFolders[0].uri.fsPath : sketchPath;
    const formatFilePath = path.join(workspacePath, '.clang-format');

    if (fs.existsSync(formatFilePath)) {
        const action = await vscode.window.showWarningMessage(
            vscode.l10n.t('A .clang-format file already exists. Overwrite?'),
            vscode.l10n.t('Overwrite'),
            vscode.l10n.t('Cancel')
        );
        if (action !== vscode.l10n.t('Overwrite')) {
            return;
        }
    }

    try {
        await vscode.workspace.fs.writeFile(vscode.Uri.file(formatFilePath), Buffer.from(ARDUINO_CLANG_FORMAT, 'utf8'));
        vscode.window.showInformationMessage(vscode.l10n.t('Arduino formatting rules (.clang-format) generated successfully!'));
        
        // 해당 파일 열기
        const doc = await vscode.workspace.openTextDocument(formatFilePath);
        await vscode.window.showTextDocument(doc);
    } catch (e) {
        vscode.window.showErrorMessage(vscode.l10n.t('Failed to create .clang-format file.'));
    }
}
