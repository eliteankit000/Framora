export interface ValidationIssue {
  id: string;
  reason: string;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

export function validateHyperFramesComposition(htmlSource: string): ValidationResult;
