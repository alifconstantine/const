import type { ConstDiveLanguage } from "../../electron/constdive/types";

export const workbenchLiteByLanguage: Record<
  ConstDiveLanguage,
  {
    common: {
      close: string;
      copied: string;
      copy: string;
      error: string;
      failedToCopy: string;
      loading: string;
      preview: string;
      success: string;
      undoAll: string;
    };
    rightPane: {
      filePreview: string;
      review: string;
    };
    intelligenceUi: {
      noRows: string;
      preparing: string;
      rowCount: string;
      searchTable: string;
      showSource: string;
      sortColumn: string;
      submitFailed: string;
      tableTitle: string;
      unavailable: string;
    };
    workbench: {
      askingQuestions: string;
      copyCode: string;
      downloadCsv: string;
      expandTable: string;
      fileChanged: string;
      filesChanged: string;
      reviewDialogTitle: string;
      showEarlierActivity: string;
      thinkingEffort: string;
      thinkingPreview: string;
      thinkingWithDuration: string;
      thoughtFor: string;
      waitingApproval: string;
      waitingForBackground: string;
      workedFor: string;
      working: string;
      workingFor: string;
    };
  }
> = {
  en: {
    common: {
      close: "Close",
      copied: "Copied",
      copy: "Copy",
      error: "Error",
      failedToCopy: "Failed to copy",
      loading: "Loading...",
      preview: "Preview",
      success: "Success",
      undoAll: "Undo All",
    },
    rightPane: {
      filePreview: "File preview",
      review: "Review",
    },
    intelligenceUi: {
      noRows: "No matching rows",
      preparing: "Preparing interactive view...",
      rowCount: "{count} rows",
      searchTable: "Search table...",
      showSource: "Show source",
      sortColumn: "Sort column",
      submitFailed: "Failed to submit response",
      tableTitle: "Table",
      unavailable: "Interactive view unavailable",
    },
    workbench: {
      askingQuestions: "Asking questions",
      copyCode: "Copy code",
      downloadCsv: "Download CSV",
      expandTable: "Expand table",
      fileChanged: "1 file changed",
      filesChanged: "{count} files changed",
      reviewDialogTitle: "Review changes",
      showEarlierActivity: "Show {count} earlier steps",
      thinkingEffort: "Thinking",
      thinkingPreview: "Thinking preview",
      thinkingWithDuration: "Thought for {duration}",
      thoughtFor: "Thought for",
      waitingApproval: "Waiting for approval",
      waitingForBackground: "Waiting for background task...",
      workedFor: "Worked for",
      working: "Working...",
      workingFor: "Working for",
    },
  },
  id: {
    common: {
      close: "Tutup",
      copied: "Disalin",
      copy: "Salin",
      error: "Kesalahan",
      failedToCopy: "Gagal menyalin",
      loading: "Memuat...",
      preview: "Pratinjau",
      success: "Berhasil",
      undoAll: "Batalkan Semua",
    },
    rightPane: {
      filePreview: "Pratinjau file",
      review: "Tinjau",
    },
    intelligenceUi: {
      noRows: "Tidak ada baris cocok",
      preparing: "Menyiapkan tampilan interaktif...",
      rowCount: "{count} baris",
      searchTable: "Cari tabel...",
      showSource: "Tampilkan sumber",
      sortColumn: "Urutkan kolom",
      submitFailed: "Gagal mengirim respons",
      tableTitle: "Tabel",
      unavailable: "Tampilan interaktif tidak tersedia",
    },
    workbench: {
      askingQuestions: "Menanyakan pertanyaan",
      copyCode: "Salin kode",
      downloadCsv: "Unduh CSV",
      expandTable: "Perluas tabel",
      fileChanged: "1 file diubah",
      filesChanged: "{count} file diubah",
      reviewDialogTitle: "Tinjau perubahan",
      showEarlierActivity: "Tampilkan {count} langkah sebelumnya",
      thinkingEffort: "Berpikir",
      thinkingPreview: "Pratinjau pemikiran",
      thinkingWithDuration: "Berpikir selama {duration}",
      thoughtFor: "Berpikir selama",
      waitingApproval: "Menunggu persetujuan",
      waitingForBackground: "Menunggu tugas latar belakang...",
      workedFor: "Selesai dalam",
      working: "Sedang bekerja...",
      workingFor: "Bekerja selama",
    },
  },
  ja: {
    common: {
      close: "閉じる",
      copied: "コピーしました",
      copy: "コピー",
      error: "エラー",
      failedToCopy: "コピーに失敗しました",
      loading: "読み込み中...",
      preview: "プレビュー",
      success: "完了",
      undoAll: "すべて元に戻す",
    },
    rightPane: {
      filePreview: "ファイルプレビュー",
      review: "レビュー",
    },
    intelligenceUi: {
      noRows: "一致する行がありません",
      preparing: "インタラクティブビューを準備中...",
      rowCount: "{count} 行",
      searchTable: "テーブルを検索...",
      showSource: "ソースを表示",
      sortColumn: "列を並び替え",
      submitFailed: "送信に失敗しました",
      tableTitle: "テーブル",
      unavailable: "インタラクティブビューは利用できません",
    },
    workbench: {
      askingQuestions: "質問中",
      copyCode: "コードをコピー",
      downloadCsv: "CSVをダウンロード",
      expandTable: "テーブルを展開",
      fileChanged: "1 ファイル変更",
      filesChanged: "{count} ファイル変更",
      reviewDialogTitle: "変更をレビュー",
      showEarlierActivity: "以前の {count} ステップを表示",
      thinkingEffort: "思考",
      thinkingPreview: "思考プレビュー",
      thinkingWithDuration: "{duration} 思考しました",
      thoughtFor: "思考時間",
      waitingApproval: "承認待ち",
      waitingForBackground: "バックグラウンドタスクを待機中...",
      workedFor: "処理時間",
      working: "処理中...",
      workingFor: "処理時間",
    },
  },
  zh: {
    common: {
      close: "关闭",
      copied: "已复制",
      copy: "复制",
      error: "错误",
      failedToCopy: "复制失败",
      loading: "加载中...",
      preview: "预览",
      success: "成功",
      undoAll: "全部撤销",
    },
    rightPane: {
      filePreview: "文件预览",
      review: "审查",
    },
    intelligenceUi: {
      noRows: "无匹配行",
      preparing: "正在准备交互视图...",
      rowCount: "{count} 行",
      searchTable: "搜索表格...",
      showSource: "显示源码",
      sortColumn: "排序列",
      submitFailed: "提交失败",
      tableTitle: "表格",
      unavailable: "交互视图不可用",
    },
    workbench: {
      askingQuestions: "提问中",
      copyCode: "复制代码",
      downloadCsv: "下载 CSV",
      expandTable: "展开表格",
      fileChanged: "1 个文件已更改",
      filesChanged: "{count} 个文件已更改",
      reviewDialogTitle: "审查更改",
      showEarlierActivity: "显示前 {count} 个步骤",
      thinkingEffort: "思考",
      thinkingPreview: "思考预览",
      thinkingWithDuration: "思考了 {duration}",
      thoughtFor: "思考耗时",
      waitingApproval: "等待批准",
      waitingForBackground: "等待后台任务...",
      workedFor: "耗时",
      working: "处理中...",
      workingFor: "已运行",
    },
  },
  es: {
    common: {
      close: "Cerrar",
      copied: "Copiado",
      copy: "Copiar",
      error: "Error",
      failedToCopy: "Error al copiar",
      loading: "Cargando...",
      preview: "Vista previa",
      success: "Éxito",
      undoAll: "Deshacer todo",
    },
    rightPane: {
      filePreview: "Vista previa de archivo",
      review: "Revisar",
    },
    intelligenceUi: {
      noRows: "Sin filas coincidentes",
      preparing: "Preparando vista interactiva...",
      rowCount: "{count} filas",
      searchTable: "Buscar en tabla...",
      showSource: "Mostrar fuente",
      sortColumn: "Ordenar columna",
      submitFailed: "Error al enviar respuesta",
      tableTitle: "Tabla",
      unavailable: "Vista interactiva no disponible",
    },
    workbench: {
      askingQuestions: "Haciendo preguntas",
      copyCode: "Copiar código",
      downloadCsv: "Descargar CSV",
      expandTable: "Expandir tabla",
      fileChanged: "1 archivo modificado",
      filesChanged: "{count} archivos modificados",
      reviewDialogTitle: "Revisar cambios",
      showEarlierActivity: "Mostrar {count} pasos anteriores",
      thinkingEffort: "Pensando",
      thinkingPreview: "Vista previa",
      thinkingWithDuration: "Pensó durante {duration}",
      thoughtFor: "Pensó durante",
      waitingApproval: "Esperando aprobación",
      waitingForBackground: "Esperando tarea en segundo plano...",
      workedFor: "Trabajó",
      working: "Trabajando...",
      workingFor: "Trabajando",
    },
  },
};
