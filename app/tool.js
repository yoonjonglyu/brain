class Tool {
  /**
   * Extracts XML-like tags and their content from a string using regex.
   * @param {string} input - The input string to parse.
   * @returns {Array<{tag: string, content: string}>} An array of objects containing the tag name and content.
   */
  parseXML(input) {
    const results = [];
    const regex = /<([^>\s]+)>([\s\S]*?)<\/\1>/g;
    let match;

    while ((match = regex.exec(input)) !== null) {
      results.push({
        tag: match[1],
        content: match[2].trim()
      });
    }
    return results;
  }

  /**
   * Extracts and parses a JSON object or array from a string.
   * @param {string} input - The input string to parse.
   * @returns {Object|Array|null} The parsed JSON content, or null if no valid JSON is found.
   */
  parseJSON(input) {
    try {
      // Find the first occurrence of '{' or '[' and the last occurrence of '}' or ']'
      const startBrace = input.indexOf('{');
      const startBracket = input.indexOf('[');
      const endBrace = input.lastIndexOf('}');
      const endBracket = input.lastIndexOf(']');

      let start = -1;
      if (startBrace !== -1 && (startBracket === -1 || startBrace < startBracket)) {
        start = startBrace;
      } else if (startBracket !== -1) {
        start = startBracket;
      }

      let end = -1;
      if (endBrace !== -1 && (endBracket === -1 || endBrace > endBracket)) {
        end = endBrace;
      } else if (endBracket !== -1) {
        end = endBracket;
      }

      if (start === -1 || end === -1 || end < start) {
        return null;
      }

      const jsonString = input.substring(start, end + 1);
      return JSON.parse(jsonString);
    } catch (error) {
      return null;
    }
  }

  /**
   * Parses both XML and JSON from the input string.
   * @param {string} input - The input string to parse.
   * @returns {Object} An object containing 'xml' (array) and 'json' (parsed object/array/null).
   */
  parseAll(input) {
    return {
      xml: this.parseXML(input),
      json: this.parseJSON(input)
    };
  }
}

module.exports = new Tool();