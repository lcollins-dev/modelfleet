export interface IMcpPage<Row> {
  page: number;
  pages: number;
  total: number;
  rows: Row[];
}
