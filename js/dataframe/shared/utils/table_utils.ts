import type { CellValue, Headers, TableData } from "../types";
import { dsvFormat } from "d3-dsv";

export function make_cell_id(row: number, col: number): string {
	return `cell-${row}-${col}`;
}

export function make_header_id(col: number): string {
	return `header-${col}`;
}

export async function copy_table_data(
	data: TableData,
	selected_cells: [number, number][]
): Promise<void> {
	if (!data || !data.length) return;

	const csv = selected_cells.reduce(
		(acc: { [key: string]: { [key: string]: string } }, [row, col]) => {
			acc[row] = acc[row] || {};
			// only the headers are padded out to the column count on the way in, so
			// a selection can name a cell a short row does not have
			const cell = data[row]?.[col];
			const value = cell ? String(cell.value) : "";
			acc[row][col] =
				value.includes(",") || value.includes('"') || value.includes("\n")
					? `"${value.replace(/"/g, '""')}"`
					: value;
			return acc;
		},
		{}
	);

	const rows = Object.keys(csv).sort((a, b) => +a - +b);
	if (!rows.length) return;

	// every column any selected row contributes: taking them from the first row
	// alone drops the rest of a selection that is not rectangular there
	const cols = Array.from(
		new Set(rows.flatMap((r) => Object.keys(csv[r])))
	).sort((a, b) => +a - +b);
	const text = rows
		.map((r) => cols.map((c) => csv[r][c] || "").join(","))
		.join("\n");

	try {
		await navigator.clipboard.writeText(text);
	} catch (err) {
		throw new Error("Failed to copy to clipboard: " + (err as Error).message);
	}
}

export async function parse_table_file(
	file: File
): Promise<{ headers: Headers; values: CellValue[][] }> {
	const text = await file.text();
	if (!text.trim()) return { headers: [], values: [] };
	// the drop zone only accepts .csv and .tsv, so the extension goes first and
	// wins any tie, but a mislabeled file is still read by its content: a
	// separator only takes the file if it splits every line the same way, which
	// is what tells a real separator from one that sits in a header name. the
	// split is d3's rather than a raw count, so a separator inside a quoted
	// field does not throw the detection off.
	const by_extension = file.name.toLowerCase().endsWith(".tsv") ? "\t" : ",";
	const candidates = by_extension === "\t" ? ["\t", ","] : [",", "\t"];
	let consistent: string[][] | undefined;
	let ragged: string[][] | undefined;
	let unsplit: string[][] | undefined;
	for (const delimiter of candidates) {
		// blank lines are removed before parsing, so a quoted empty record
		// is kept and a blank line is not read as a short row
		const parsed = dsvFormat(delimiter)
			.parseRows(without_blank_lines(text));
		const width = parsed[0]?.length ?? 0;
		// the extension is first in `candidates`, so this keeps its parse for the
		// single-column case rather than running it again at the end
		unsplit ??= parsed;
		if (width < 2) continue;
		if (parsed.every((row) => row.length === width)) {
			consistent = parsed;
			break;
		}
		// a separator that splits the header but leaves the rows uneven is
		// usually the one that just happens to appear in a header name. keep it
		// only in case the other does not split at all, where a ragged table is
		// still better to report on than an unsplit one
		ragged ??= parsed;
	}
	const [head = [], ...rest] = consistent ?? ragged ?? unsplit ?? [];
	return { headers: head.map((h) => h ?? ""), values: rest };
}

// Remove truly blank lines before parsing. After parsing, a blank line and
// a quoted empty record (`""`) both become [""], so filtering parsed rows
// would drop the quoted record too. Blank lines inside a quoted field are
// part of that field and are kept.
function without_blank_lines(text: string): string {
	let in_quotes = false;
	let at_field_start = true;
	const kept: string[] = [];

	for (const line of text.split("\n")) {
		const content = line.endsWith("\r") ? line.slice(0, -1) : line;
		if (!in_quotes && content === "") continue;
		kept.push(line);

		for (let i = 0; i < content.length; i++) {
			const char = content[i];
			if (in_quotes) {
				if (char === '"') {
					if (content[i + 1] === '"') i++;
					else in_quotes = false;
				}
			} else if (char === '"' && at_field_start) {
				in_quotes = true;
				at_field_start = false;
			} else {
				at_field_start = char === "," || char === "\t";
			}
		}
		if (!in_quotes) at_field_start = true;
	}

	return kept.join("\n");
}
