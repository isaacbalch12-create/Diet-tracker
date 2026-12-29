let params: Record<string, string> = {};
export const currentParams = () => params;
export const setCurrentParams = (p: Record<string, string>) => {
  params = p;
};
