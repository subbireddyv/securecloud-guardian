import type { ComponentProps } from "react";

// The roles are written out because a phone shows the rows as blocks, and browsers may then
// stop treating the elements as a table.

export function Table({ children, ...props }: ComponentProps<"table">) {
  return (
    <div className="table-container">
      <table role="table" {...props}>
        {children}
      </table>
    </div>
  );
}

export function TableHeader({ columns }: { columns: string[] }) {
  return (
    <thead role="rowgroup">
      <tr role="row">
        {columns.map((column) => (
          <th key={column} role="columnheader" scope="col">
            {column}
          </th>
        ))}
      </tr>
    </thead>
  );
}

export const TableBody = (props: ComponentProps<"tbody">) => <tbody role="rowgroup" {...props} />;

export const TableRow = (props: ComponentProps<"tr">) => <tr role="row" {...props} />;

export const TableRowHeader = (props: ComponentProps<"th">) => <th role="rowheader" scope="row" {...props} />;

/** The label is shown on narrow screens, where the row with the column names is hidden. */
export const TableCell = ({ label, ...props }: ComponentProps<"td"> & { label?: string }) => (
  <td role="cell" data-label={label} {...props} />
);
