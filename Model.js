/**
 * Model namespace for Database interactions.
 */
const Model = {

    // Sheet Names
    SHEET_CONFIG: "Config",
    SHEET_TEACHERS: "Profesorado",
    SHEET_STUDENTS: "Estudiantes",
    SHEET_GROUPS: "Grupos",
    SHEET_QUESTIONS: "Preguntas",
    SHEET_RESPONSES: "Respuestas",

    /**
     * Get the active spreadsheet.
     */
    getDb: function () {
        return SpreadsheetApp.getActiveSpreadsheet();
    },

    /**
     * Initialize the database structure.
     */
    setupDatabase: function () {
        const ss = this.getDb();

        // 1. Config
        let configSheet = ss.getSheetByName(this.SHEET_CONFIG);
        if (!configSheet) {
            configSheet = ss.insertSheet(this.SHEET_CONFIG);
            configSheet.appendRow(["Key", "Value"]);
            configSheet.appendRow(["surveyActive", "false"]);
            configSheet.appendRow(["showFeedback", "false"]);
            configSheet.appendRow(["allowSelfEval", "false"]);
            configSheet.appendRow(["highlightTeacherFeedback", "false"]);
        }

        // 2. Teachers
        let teacherSheet = ss.getSheetByName(this.SHEET_TEACHERS);
        if (!teacherSheet) {
            teacherSheet = ss.insertSheet(this.SHEET_TEACHERS);
            teacherSheet.appendRow(["Email", "Name"]);
            teacherSheet.appendRow([Session.getActiveUser().getEmail(), "Admin"]);
        }

        // 3. Students
        let studentSheet = ss.getSheetByName(this.SHEET_STUDENTS);
        if (!studentSheet) {
            studentSheet = ss.insertSheet(this.SHEET_STUDENTS);
            studentSheet.appendRow(["Name", "Email", "GroupCode"]);
        }

        // 3b. Groups
        let groupSheet = ss.getSheetByName(this.SHEET_GROUPS);
        if (!groupSheet) {
            groupSheet = ss.insertSheet(this.SHEET_GROUPS);
            groupSheet.appendRow(["Code", "Name", "GameTitle", "ImageURL"]);
        }

        // 4. Questions
        let questionSheet = ss.getSheetByName(this.SHEET_QUESTIONS);
        if (!questionSheet) {
            questionSheet = ss.insertSheet(this.SHEET_QUESTIONS);
            questionSheet.appendRow(["ID", "Text", "Type", "Required"]); // Type: SCALE_1_10, TEXT
        }

        // 5. Responses
        let responseSheet = ss.getSheetByName(this.SHEET_RESPONSES);
        if (!responseSheet) {
            responseSheet = ss.insertSheet(this.SHEET_RESPONSES);
            responseSheet.appendRow(["Timestamp", "ReviewerEmail", "TargetGroup", "QuestionID", "AnswerValue"]);
        }
    },

    /**
     * Get Configuration object.
     */
    getConfig: function () {
        const sheet = this.getDb().getSheetByName(this.SHEET_CONFIG);
        const data = sheet.getDataRange().getValues();
        const config = {};
        // Skip header
        for (let i = 1; i < data.length; i++) {
            let val = data[i][1];
            // Convert boolean strings
            if (val === "true") val = true;
            if (val === "false") val = false;
            config[data[i][0]] = val;
        }
        return config;
    },

    /**
     * Save Configuration.
     */
    saveConfig: function (newConfig) {
        const sheet = this.getDb().getSheetByName(this.SHEET_CONFIG);
        const data = sheet.getDataRange().getValues();

        for (let i = 1; i < data.length; i++) {
            const key = data[i][0];
            if (newConfig.hasOwnProperty(key)) {
                sheet.getRange(i + 1, 2).setValue(newConfig[key]);
            }
        }
    },

    /**
     * Get list of teachers.
     */
    getTeachers: function () {
        const sheet = this.getDb().getSheetByName(this.SHEET_TEACHERS);
        const data = sheet.getDataRange().getValues();
        const teachers = [];
        for (let i = 1; i < data.length; i++) {
            teachers.push(data[i][0]);
        }
        return teachers;
    },

    /**
     * Get all teachers with details.
     */
    getTeachersData: function () {
        const sheet = this.getDb().getSheetByName(this.SHEET_TEACHERS);
        const data = sheet.getDataRange().getValues();
        const teachers = [];
        for (let i = 1; i < data.length; i++) {
            teachers.push({
                email: data[i][0],
                name: data[i][1] || 'Unknown'
            });
        }
        return teachers;
    },

    /**
     * Check if email is a teacher.
     */
    isTeacher: function (email) {
        return this.getTeachers().includes(email);
    },

    /**
     * Get student details by email.
     */
    getStudentByEmail: function (email) {
        const sheet = this.getDb().getSheetByName(this.SHEET_STUDENTS);
        const data = sheet.getDataRange().getValues();
        for (let i = 1; i < data.length; i++) {
            if (data[i][1] === email) {
                return {
                    name: data[i][0],
                    email: data[i][1],
                    group: data[i][2]
                };
            }
        }
        return null;
    },

    /**
   * Get all students.
   */
    getStudents: function () {
        const sheet = this.getDb().getSheetByName(this.SHEET_STUDENTS);
        const data = sheet.getDataRange().getValues();
        const students = [];
        for (let i = 1; i < data.length; i++) {
            if (data[i][0] && data[i][1]) { // Check Name and Email
                students.push({
                    name: data[i][0],
                    email: data[i][1],
                    group: data[i][2]
                });
            }
        }
        return students;
    },

    /**
     * Save Students (Overwrite or Append? Let's Overwrite for management).
     */
    saveStudents: function (students) {
        const sheet = this.getDb().getSheetByName(this.SHEET_STUDENTS);
        sheet.clearContents();
        sheet.appendRow(["Name", "Email", "GroupCode"]);

        const rows = students.map(s => [s.name, s.email, s.group]);
        if (rows.length > 0) {
            sheet.getRange(2, 1, rows.length, 3).setValues(rows);
        }
    },

    /**
     * Get all groups with details.
     */
    getGroups: function () {
        const sheet = this.getDb().getSheetByName(this.SHEET_GROUPS);
        if (!sheet) return []; // Safety check
        const data = sheet.getDataRange().getValues();
        const groups = [];
        for (let i = 1; i < data.length; i++) {
            if (data[i][0]) { // Check Code
                groups.push({
                    code: data[i][0],
                    name: data[i][1] || '',
                    gameTitle: data[i][2] || '',
                    image: data[i][3] || ''
                });
            }
        }
        return groups;
    },

    /**
     * Save Groups.
     */
    saveGroups: function (groups) {
        const sheet = this.getDb().getSheetByName(this.SHEET_GROUPS);
        sheet.clearContents();
        sheet.appendRow(["Code", "Name", "GameTitle", "ImageURL"]);

        const rows = groups.map(g => [g.code, g.name, g.gameTitle, g.image]);
        if (rows.length > 0) {
            sheet.getRange(2, 1, rows.length, 4).setValues(rows);
        }
    },

    /**
     * Get Questions.
     */
    getQuestions: function () {
        const sheet = this.getDb().getSheetByName(this.SHEET_QUESTIONS);
        const data = sheet.getDataRange().getValues();
        const questions = [];
        for (let i = 1; i < data.length; i++) {
            questions.push({
                id: data[i][0],
                text: data[i][1],
                type: data[i][2],
                required: String(data[i][3]).toLowerCase() === 'true'
            });
        }
        return questions;
    },

    /**
     * Save Questions (Overwrite).
     */
    saveQuestions: function (questions) {
        const sheet = this.getDb().getSheetByName(this.SHEET_QUESTIONS);
        sheet.clearContents();
        sheet.appendRow(["ID", "Text", "Type", "Required"]);

        const rows = questions.map(q => [q.id, q.text, q.type, q.required]);
        if (rows.length > 0) {
            sheet.getRange(2, 1, rows.length, 4).setValues(rows);
        }
    },

    /**
     * Save a response (or update existing).
     * Strategy: Delete previous answers for this reviewer+targetGroup, then append new ones.
     */
    saveResponse: function (reviewerEmail, targetGroup, answers) {
        const sheet = this.getDb().getSheetByName(this.SHEET_RESPONSES);
        const data = sheet.getDataRange().getValues();

        // Find rows to delete (reverse order to avoid index shift)
        const rowsToDelete = [];
        for (let i = data.length - 1; i >= 1; i--) {
            if (data[i][1] === reviewerEmail && data[i][2] === targetGroup) {
                rowsToDelete.push(i + 1);
            }
        }

        // Ideally we would batch delete, but GAS doesn't support non-contiguous delete easily.
        // For simplicity/performance in small scale, we can just mark them as deleted or filter them out in read.
        // Better approach for GAS: Read all, filter in memory, write back all. 
        // OR: Just append and always read the LATEST. 
        // Let's go with: Filter in memory and rewrite. It's safer for consistency.

        const newRows = [];
        // Keep rows that are NOT from this reviewer for this group
        for (let i = 1; i < data.length; i++) {
            // Filter out empty rows and rows to be replaced
            if (data[i][1] && !(data[i][1] === reviewerEmail && data[i][2] === targetGroup)) {
                newRows.push(data[i]);
            }
        }

        // Add new answers
        const timestamp = new Date();
        answers.forEach(ans => {
            newRows.push([timestamp, reviewerEmail, targetGroup, ans.questionId, ans.value]);
        });

        // Write back
        if (data.length > 1) {
            sheet.getRange(2, 1, data.length - 1, 5).clearContent();
        }

        if (newRows.length > 0) {
            sheet.getRange(2, 1, newRows.length, 5).setValues(newRows);
        }
    },

    /**
     * Get responses by a specific reviewer.
     */
    getResponsesByReviewer: function (reviewerEmail) {
        const sheet = this.getDb().getSheetByName(this.SHEET_RESPONSES);
        const data = sheet.getDataRange().getValues();
        const responses = [];

        for (let i = 1; i < data.length; i++) {
            if (data[i][1] === reviewerEmail) {
                let ts = data[i][0];
                // Ensure timestamp is a string to avoid serialization issues
                if (ts instanceof Date) ts = ts.toISOString();

                responses.push({
                    timestamp: ts,
                    targetGroup: data[i][2],
                    questionId: data[i][3],
                    value: data[i][4]
                });
            }
        }
        return responses;
    },

    /**
     * Get all responses (for Teacher).
     */
    getAllResponses: function () {
        const sheet = this.getDb().getSheetByName(this.SHEET_RESPONSES);
        const data = sheet.getDataRange().getValues();
        const responses = [];

        for (let i = 1; i < data.length; i++) {
            if (data[i][1]) { // Check ReviewerEmail to filter empty rows
                let ts = data[i][0];
                if (ts instanceof Date) ts = ts.toISOString();

                responses.push({
                    timestamp: ts,
                    reviewerEmail: data[i][1],
                    targetGroup: data[i][2],
                    questionId: data[i][3],
                    value: data[i][4]
                });
            }
        }
        return responses;
    },

    /**
     * Get responses for a specific target group (Anonymous).
     */
    getResponsesForGroup: function (targetGroup) {
        const sheet = this.getDb().getSheetByName(this.SHEET_RESPONSES);
        const data = sheet.getDataRange().getValues();
        const responses = [];
        const teachers = this.getTeachers(); // Get list of teachers

        for (let i = 1; i < data.length; i++) {
            if (data[i][2] === targetGroup) {
                responses.push({
                    questionId: data[i][3],
                    value: data[i][4],
                    isTeacher: teachers.includes(data[i][1]) // Check if reviewer is teacher
                });
            }
        }
        return responses;
    }
};
