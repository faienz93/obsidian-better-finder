module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  moduleNameMapper: {
    '^obsidian$': '<rootDir>/test/mocks/obsidian.ts',
    '^minisearch$': '<rootDir>/test/mocks/minisearch.ts',
    '^src/(.*)$': '<rootDir>/src/$1',
    '\\.css$': '<rootDir>/test/mocks/style.ts',
  },
};
